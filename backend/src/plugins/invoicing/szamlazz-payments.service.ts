import { Inject, Injectable } from "@nestjs/common";
import {
  ChannelService,
  EventBus,
  ID,
  isGraphQlErrorResult,
  Logger,
  Order,
  OrderService,
  PaymentService,
  RequestContext,
  RequestContextService,
  totalCoveredByPayments,
  TransactionalConnection,
} from "@vendure/core";
import { IssuedDocument } from "./issued-document.entity";
import type { AgentDocumentState, AgentDocumentQuery, SzamlazzAgent } from "./szamlazz-agent";
import type { SzamlazzConfig } from "./szamlazz-config";
import { OrderLifecycleService } from "../order-lifecycle/order-lifecycle.service";
import { paymentArrangement } from "../../shared/arrangement";
import { formatMoney, toMinorUnits } from "../../shared/currency";
import { SZAMLAZZ_AGENT, SZAMLAZZ_CONFIG } from "./invoicing.service";
import {
  correlateIpn,
  coveredTotal,
  ipnCurrencyNote,
  parseIpnBody,
  paymentsRecordedFrom,
  reconcileDocument,
  type IpnNotification,
  type Reconciliation,
  type ReconciliationFlag,
} from "./reconciliation";
import { SzamlazzFlagEvent } from "./szamlazz-flag-event";

export const LOG_CONTEXT = "SzamlazzPaymentsService";

/**
 * The Számlázz.hu money side (ADR 0021 §5): the IPN receiver is the fast
 * path, the reconciliation sweep the correctness mechanism — both converge
 * on `applyDocumentState`, which acts only on the re-queried document state
 * and never on a pushed amount. The order's payment recording rides the
 * same paths the Barion callback and the dashboard's deposit recording use,
 * so the order settles through the normal state process (and the invoicing
 * hooks fire the documents).
 */
@Injectable()
export class SzamlazzPaymentsService {
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly eventBus: EventBus,
    private readonly orderService: OrderService,
    private readonly paymentService: PaymentService,
    private readonly requestContextService: RequestContextService,
    private readonly channelService: ChannelService,
    private readonly orderLifecycle: OrderLifecycleService,
    @Inject(SZAMLAZZ_AGENT) private readonly agent: SzamlazzAgent,
    @Inject(SZAMLAZZ_CONFIG) private readonly config: SzamlazzConfig
  ) {}

  /** The receiver's processing step (the controller answers 200 regardless). */
  async acceptIpn(body: unknown): Promise<void> {
    const notification = parseIpnBody(body);

    if (notification === null) {
      Logger.warn(
        "A Számlázz.hu IPN törzse nem volt értelmezhető (az összegeknek egész HUF értéknek kell lenniük) — eldobva.",
        LOG_CONTEXT
      );
      return;
    }

    const ctx = await this.jobContext();
    const order = await this.resolveOrder(ctx, notification);

    if (!order) {
      Logger.warn(
        `A Számlázz.hu IPN nem oldható fel (dokumentum: ${notification.szlahu_szamlaszam}, rendelés: ${notification.szlahu_rendelesszam ?? "nincs"}).`,
        LOG_CONTEXT
      );
      return;
    }

    const covered = coveredTotal(order.payments);
    const currencyNote = ipnCurrencyNote({
      currencyCode: order.currencyCode,
      documentNumber: notification.szlahu_szamlaszam,
      covered,
      total: order.totalWithTax,
    });

    if (currencyNote !== null) {
      if (covered >= order.totalWithTax) {
        Logger.info(
          `A(z) ${order.code} rendelés (${order.currencyCode}) IPN-értesítése (${notification.szlahu_szamlaszam}) eldobva: a fizetése már rögzítve van, az értesítés nem hordozhat hírt.`,
          LOG_CONTEXT
        );
        return;
      }

      await this.note(ctx, order, currencyNote);
      return;
    }

    const rows = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode: order.code },
    });

    const correlation = correlateIpn(notification, rows, new Set([order.code]));

    if (correlation.kind === "unissued-document") {
      let notificationAmount = `? ${order.currencyCode}`;

      if (notification.szlahu_kifizetettbrutto !== undefined) {
        notificationAmount = formatMoney(
          toMinorUnits(notification.szlahu_kifizetettbrutto, order.currencyCode),
          order.currencyCode,
          "hu-HU"
        );
      }

      await this.flag(
        ctx,
        order,
        null,
        `Számlázz.hu fizetés-értesítés érkezett egy nem általunk kiállított dokumentumról (${notification.szlahu_szamlaszam}, ${notificationAmount}) — kezeld kézzel.`
      );
      return;
    }

    if (correlation.kind === "unknown-order") {
      Logger.warn(
        `A Számlázz.hu IPN dokumentuma nem ismert (${notification.szlahu_szamlaszam}) — eldobva.`,
        LOG_CONTEXT
      );
      return;
    }

    // The re-query is the real check: never the pushed amounts. A deleted
    // díjbekérő (the account's auto-invoicing) falls back to the order
    // number — the auto-issued invoice inherited it.
    let fresh = await this.queryDocument(order.currencyCode, correlation.documentNumber);

    if (!fresh.ok && fresh.errorCode === 7) {
      fresh = await this.queryDocument(order.currencyCode, undefined, order.code);
    }

    if (!fresh.ok) {
      Logger.error(
        `A(z) ${order.code} rendelés dokumentumának (${correlation.documentNumber}) friss állapota nem kérdezhető le: ${fresh.message} — a következő egyeztetés pótolja.`,
        LOG_CONTEXT
      );
      return;
    }

    await this.applyDocumentState(ctx, order.id, fresh.state);
  }

  /**
   * The one reconciliation function (the IPN receiver and the sweep both
   * call it): the fresh document state decides, idempotently — the order's
   * covered total collapses duplicates, and the recording rides the shared
   * admin paths.
   */
  async applyDocumentState(
    ctx: RequestContext,
    orderId: ID,
    state: AgentDocumentState
  ): Promise<void> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId },
      relations: { payments: { refunds: true }, shippingLines: { shippingMethod: true } },
    });

    if (!order) {
      Logger.error(
        `A(z) ${String(orderId)} azonosítójú rendelés eltűnt — a dokumentumállapot (${state.documentNumber}) nem egyeztethető.`,
        LOG_CONTEXT
      );
      return;
    }

    const orderCurrencyCode: string = order.currencyCode;

    if (state.currencyCode !== orderCurrencyCode) {
      await this.flag(
        ctx,
        order,
        state,
        `A(z) ${state.documentNumber} dokumentum pénzneme (${state.currencyCode}) eltér a rendelés pénznemétől (${order.currencyCode}) — fizetést nem rögzítettünk.`
      );
      return;
    }

    const deficit = order.totalWithTax - totalCoveredByPayments(order);
    const decision = reconcileDocument({
      state: order.state,
      arrangement: paymentArrangement(order),
      covered: coveredTotal(order.payments),
      deficit,
      total: order.totalWithTax,
      cumulative: state.payments.reduce((sum, payment) => sum + payment.amount, 0),
      documentPaid: paymentsRecordedFrom(order.payments, state.documentNumber),
      tipus: state.tipus,
      deadlinePassed: deadlinePassedOf(state.paymentDeadline),
    });

    await this.executeDecision(ctx, order, state, decision, deficit);
  }

  private async executeDecision(
    ctx: RequestContext,
    order: Order,
    state: AgentDocumentState,
    decision: Reconciliation,
    deficit: number
  ): Promise<void> {
    if (decision.kind === "none") {
      return;
    }

    if (decision.kind === "flag") {
      await this.flagByKind(ctx, order, state, decision.flag);
      return;
    }

    if (decision.kind === "record-deposit") {
      await this.orderLifecycle.recordDepositPayment(ctx, order.id, state.documentNumber);

      if (decision.excess > 0) {
        const arrangement = paymentArrangement(order);
        const deposit = arrangement.kind === "deposit" ? arrangement.deposit : 0;
        const cumulative = state.payments.reduce((sum, payment) => sum + payment.amount, 0);

        await this.flag(
          ctx,
          order,
          state,
          `A(z) ${state.documentNumber} dokumentumon az előlegnél magasabb összeg érkezett: ${formatMoney(cumulative, order.currencyCode, "hu-HU")} a(z) ${formatMoney(deposit, order.currencyCode, "hu-HU")} előleg helyett (${formatMoney(decision.excess, order.currencyCode, "hu-HU")} többlet) — az előleget rögzítettük, a többletet kézzel kell kezelni.`
        );
      }

      return;
    }

    if (decision.kind === "recover-deposit-transition") {
      const transition = await this.orderService.transitionToState(ctx, order.id, "DepositPaid");

      if (isGraphQlErrorResult(transition)) {
        Logger.error(
          `A(z) ${order.code} rendelés előlege rögzült, de nem mozdítható DepositPaid-ba: ${transition.message}`,
          LOG_CONTEXT
        );
      }

      return;
    }

    if (decision.excess > 0) {
      Logger.error(
        `A(z) ${state.documentNumber} dokumentumon a rögzített állapot meghaladja a rendelés összegét (${formatMoney(decision.excess, order.currencyCode, "hu-HU")} többlet) — a rendelés összegét rögzítettük, a többletet kézzel kell kezelni.`,
        LOG_CONTEXT
      );
    }

    await this.paymentService.createManualPayment(ctx, order, decision.amount, {
      orderId: order.id,
      method: "bank-transfer",
      transactionId: state.documentNumber,
      metadata: { role: "full", szamlazzDocument: state.documentNumber },
    });

    Logger.info(
      `A(z) ${order.code} rendelésre ${formatMoney(decision.amount, order.currencyCode, "hu-HU")} átutalás rögzítve (Számlázz.hu: ${state.documentNumber}).`,
      LOG_CONTEXT
    );

    if (order.state === "ArrangingAdditionalPayment" && decision.amount >= deficit) {
      await this.settleAdditionalPayment(ctx, order.id);
    }
  }

  /**
   * The default payment process never settles an order out of
   * `ArrangingAdditionalPayment` (Vendure's own exclusion), so a completed
   * deficit recording moves the order on itself — the same explicit
   * transition the deposit recording and the GLS delivery leg make.
   */
  private async settleAdditionalPayment(ctx: RequestContext, orderId: ID): Promise<void> {
    const transition = await this.orderService.transitionToState(ctx, orderId, "PaymentSettled");

    if (isGraphQlErrorResult(transition)) {
      Logger.error(
        `A(z) ${String(orderId)} azonosítójú rendelés pótfizetése rögzült, de nem mozdítható PaymentSettled-be: ${transition.message}`,
        LOG_CONTEXT
      );
      return;
    }

    Logger.info(
      `A(z) ${String(orderId)} azonosítójú rendelés pótfizetése kiegyenlítette az összeget — PaymentSettled.`,
      LOG_CONTEXT
    );
  }

  private async flagByKind(
    ctx: RequestContext,
    order: Order,
    state: AgentDocumentState,
    flag: ReconciliationFlag
  ): Promise<void> {
    const cumulative = state.payments.reduce((sum, payment) => sum + payment.amount, 0);

    if (flag === "partial-deposit") {
      const arrangement = paymentArrangement(order);
      const deposit = arrangement.kind === "deposit" ? arrangement.deposit : 0;

      await this.flag(
        ctx,
        order,
        state,
        `A(z) ${state.documentNumber} díjbekérőn részleges átutalás látszik: ${formatMoney(cumulative, order.currencyCode, "hu-HU")} a ${formatMoney(deposit, order.currencyCode, "hu-HU")} előlegből — a rögzítés a teljes előleg beérkezésekor következik.`
      );
      return;
    }

    await this.flag(
      ctx,
      order,
      state,
      `A(z) ${state.documentNumber} díjbekérő fizetési határideje (${state.paymentDeadline ?? "?"}) lejárt és fizetés nem látszik a dokumentumon.`
    );
  }

  /** One owner notification per document: the note and the email fire once. */
  private async flag(
    ctx: RequestContext,
    order: Order,
    state: AgentDocumentState | null,
    detail: string
  ): Promise<void> {
    const rows = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode: order.code },
    });
    const row =
      state === null
        ? undefined
        : rows.find((candidate) => candidate.documentNumber === state.documentNumber);

    if (row !== undefined && row.ownerFlaggedAt !== null) {
      return;
    }

    if (row !== undefined) {
      await this.connection
        .getRepository(ctx, IssuedDocument)
        .update({ id: row.id }, { ownerFlaggedAt: new Date() });
    }

    await this.orderService.addNoteToOrder(ctx, {
      id: order.id,
      isPublic: false,
      note: detail,
    });

    await this.eventBus.publish(new SzamlazzFlagEvent(ctx, String(order.id), order.code, detail));

    Logger.warn(
      `A(z) ${order.code} rendelés fizetés-figyelmeztetést kapott: ${detail}`,
      LOG_CONTEXT
    );
  }

  /** The non-HUF refusal: a private note only — no email (order-lifecycle spec). */
  private async note(ctx: RequestContext, order: Order, detail: string): Promise<void> {
    await this.orderService.addNoteToOrder(ctx, {
      id: order.id,
      isPublic: false,
      note: detail,
    });

    Logger.info(
      `A(z) ${order.code} rendelés IPN-jegyzetet kapott (email nélkül): ${detail}`,
      LOG_CONTEXT
    );
  }

  private async resolveOrder(
    ctx: RequestContext,
    notification: IpnNotification
  ): Promise<Order | null> {
    const orderNumber = notification.szlahu_rendelesszam;

    if (orderNumber !== undefined) {
      return this.connection.getRepository(ctx, Order).findOne({
        where: { code: orderNumber },
        relations: { payments: true },
      });
    }

    const row = await this.connection.getRepository(ctx, IssuedDocument).findOne({
      where: { documentNumber: notification.szlahu_szamlaszam },
    });

    if (row === null) {
      return null;
    }

    return this.connection.getRepository(ctx, Order).findOne({
      where: { code: row.orderCode },
      relations: { payments: true },
    });
  }

  private queryDocument(
    currencyCode: string,
    documentNumber?: string,
    orderNumber?: string
  ): Promise<AgentDocumentQuery> {
    return this.agent.queryDocument({
      agentKey: this.agentKey(),
      currencyCode,
      documentNumber,
      orderNumber,
    });
  }

  private agentKey(): string {
    return this.config.mode === "off" ? "" : this.config.agentKey;
  }

  private async jobContext(): Promise<RequestContext> {
    const defaultChannel = await this.channelService.getDefaultChannel();

    return this.requestContextService.create({ apiType: "admin", channelOrToken: defaultChannel });
  }
}

function deadlinePassedOf(deadline: string | undefined): boolean {
  if (deadline === undefined) {
    return false;
  }

  const today = new Date().toISOString().slice(0, 10);

  return deadline < today;
}
