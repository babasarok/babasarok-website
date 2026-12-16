import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import { Inject, Injectable, OnApplicationBootstrap } from "@nestjs/common";
import {
  ChannelService,
  Channel,
  EventBus,
  isGraphQlErrorResult,
  JobQueueService,
  LanguageCode,
  Logger,
  Order,
  OrderHistoryEntry,
  OrderModification,
  OrderService,
  PaymentMethod,
  PaymentMethodService,
  RequestContext,
  RequestContextService,
  totalCoveredByPayments,
  TransactionalConnection,
  TranslatorService,
  UserInputError,
} from "@vendure/core";
import type { JobQueue } from "@vendure/core";
import { Between, In, LessThan } from "typeorm";
import type { FindOptionsWhere } from "typeorm";
import type { ID } from "@vendure/core";
import type { PaymentMethodQuote } from "@vendure/common/lib/generated-shop-types";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { paymentArrangement, type PaymentArrangement } from "../../shared/arrangement";
import { brandNameForOrder } from "../../shared/brand";
import { formatMoney } from "../../shared/currency";
import { orderLanguage } from "../../shared/messages";
import { executeBarionRefund } from "./barion-refund";
import { bankTransferDemand } from "../../bank-transfer-handler";
import { OrderDemandChosenEvent } from "../invoicing/order-demand-chosen-event";
import {
  findUnsatisfiedDijbekero,
  loadTransferInstructions,
} from "../bank-transfer/load-transfer-instructions";
import { loadOrderStorefrontChannel } from "../storefront/order-storefront-channel";
import { OrderSwitchedToTransferEvent } from "../bank-transfer/order-switched-to-transfer-event";
import type { TransferInstructions } from "../bank-transfer/transfer-instructions";
import { encodeRefusal } from "../../shared/refusal";
import { BarionError, type BarionClient, type BarionPaymentState } from "./barion-client";
import {
  barionCallbackUrl,
  barionOriginFromRequest,
  barionRedirectUrl,
  type BarionConfig,
} from "./barion-config";
import {
  barionAdditionalPaymentStartRequest,
  barionDepositStartRequest,
  barionStartRequest,
  barionReconcilePlan,
  barionSettlePlan,
  coveredByPayments,
  type BarionOrderSnapshot,
  type BarionStatus,
} from "./barion-payment-items";
import type { BarionStartPaymentRequest } from "./barion-client";
import { BarionAlertEvent } from "./barion-alert-event";
import { BarionPayment } from "./barion-payment.entity";
import { paymentLinkTokenMatches } from "./payment-link";
import { orderAccessCookieAuthorizes } from "./order-access-cookie";
import { lineConfigurationText } from "../product/line-configuration";
import { STOREFRONTS } from "../../shared/storefront";
import {
  BANK_TRANSFER_UNAVAILABLE_MESSAGE,
  bankTransferAllowed,
} from "../../bank-transfer-handler";
import { withSetupSeedLock } from "../setup/seed-lock";
import {
  BARION_CLIENT,
  BARION_PAYMENT_METHOD_CODE,
  BarionPaymentMetadataSchema,
} from "./barion-shared";

export const BARION_CONFIG: symbol = Symbol("BARION_CONFIG");

const TransitionToSchema = z.object({ to: z.string() });
const OrderNoteSchema = z.object({ note: z.string() });
const DEFICIT_TRANSFER_NOTE =
  "A vevő átutalást választott a pótfizetéshez: a különbözetről pótdíjbekérő megy ki automatikusan, a beérkező átutalást a Számlázz.hu értesítése rögzíti.";

/** The status poll's answer, as far as the confirmation page cares. */
export interface BarionPaymentStatusResult {
  paymentId: string | null;
  status: BarionStatus;
  /** The placed order's currency once the caller may see the payment; null otherwise. */
  currencyCode: string | null;
  /**
   * Whether the buyer may pay the order by transfer (the order channel's
   * assignment, the method's enabled flag and the transfer pipeline's
   * currency capability, ADR 0022 decision 10); null while the caller may
   * not see the payment.
   */
  bankTransfer: boolean | null;
}

/** The secret the emailed payment link's token is signed with (payment-link.ts). */
export const PAYMENT_LINK_SECRET: symbol = Symbol("PAYMENT_LINK_SECRET");

const LOG_CONTEXT = "BarionService";

const CALLBACK_QUEUE_NAME = "barion-callback";

const CALLBACK_JOB_DATA_SCHEMA = z.object({ paymentId: z.string().min(1).max(100) });

/** A callback is only ever a pointer: validate the id, never trust a status. */
const CALLBACK_PAYMENT_ID_SCHEMA = z.string().trim().min(1).max(100);

const SEED_LOCK_KEY = 5_130_002;

/** Payments re-queried per sweep run: the rate stays bounded no matter the backlog. */
const SWEEP_BATCH_LIMIT = 20;

/** The pause between the sweep's gateway re-queries (Barion's 429 window is 5 s per payment). */
const SWEEP_PACING_MS = 2000;

/**
 * How long a switched row is still re-checked: Barion's default payment
 * window (30 minutes, kept per ADR 0021 §2) plus a generous margin.
 */
const SWITCHED_RECHECK_MS = 2 * 60 * 60_000;

/** A row whose gateway payment may still turn into money: running, or abandoned by a switch. */
function awaitsGatewayVerdict(status: BarionStatus): boolean {
  return status === "Processing" || status === "Switched";
}

@Injectable()
export class BarionService implements OnApplicationBootstrap {
  private callbackQueue: JobQueue<{ paymentId: string }> | null = null;

  constructor(
    private readonly connection: TransactionalConnection,
    private readonly eventBus: EventBus,
    private readonly orderService: OrderService,
    private readonly paymentMethodService: PaymentMethodService,
    private readonly jobQueueService: JobQueueService,
    private readonly requestContextService: RequestContextService,
    private readonly channelService: ChannelService,
    private readonly translator: TranslatorService,
    @Inject(BARION_CLIENT) private readonly client: BarionClient,
    @Inject(BARION_CONFIG) private readonly config: BarionConfig,
    @Inject(PAYMENT_LINK_SECRET) private readonly linkSecret: string
  ) {}

  /** One queue, concurrency 1: the same payment's callbacks run strictly in order. */
  async onApplicationBootstrap(): Promise<void> {
    this.callbackQueue = await this.jobQueueService.createQueue({
      name: CALLBACK_QUEUE_NAME,
      process: async (job) => {
        await this.processCallback(CALLBACK_JOB_DATA_SCHEMA.parse(job.data));
      },
    });

    await this.seedPaymentMethod();
    await this.assignPaymentMethodToEurChannel();
  }

  /**
   * Starts an Immediate Barion payment for the placed order's payable and
   * returns the gateway URL. The order is addressed by its code and the caller
   * is authorized by the session (the fresh placement pointer, this session's
   * own intent row, or the order's registered buyer), the order page's
   * order-scoped cookie, or the emailed payment link's token — Vendure evicts
   * a session's pointer when it comes to rest on a placed order, so the
   * pointer alone cannot carry a retried payment. The payable is the full
   * total or the deposit for an order parked in `ArrangingPayment` (ADR 0021
   * §1), and the outstanding deficit for one in `ArrangingAdditionalPayment`
   * (a modification raised the total; the customer order page collects it).
   * Refusals travel as coded refusals: the site owns the wording.
   */
  async createPaymentIntent(
    ctx: RequestContext,
    orderCode: string,
    linkToken?: string | null
  ): Promise<{ paymentId: string; gatewayUrl: string }> {
    if (this.config.mode === "disabled") {
      throw barionIntentFailed();
    }

    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: {
        lines: { productVariant: true },
        customer: { user: true },
        payments: { refunds: true },
        shippingLines: { shippingMethod: true },
      },
    });

    if (!order || order.active) {
      throw barionOrderState();
    }

    if (order.state === "ArrangingPayment") {
      if (coveredByPayments(order)) {
        throw barionOrderState();
      }
    } else if (order.state === "ArrangingAdditionalPayment") {
      if (deficitOf(order) <= 0) {
        throw barionOrderState();
      }
    } else {
      throw barionOrderState();
    }

    if (!(await this.authorizedForOrder(ctx, order, linkToken))) {
      throw barionOrderState();
    }

    if (
      order.state === "ArrangingPayment" &&
      (await this.latestIntentRow(ctx, order.id))?.status === "Switched"
    ) {
      throw barionOrderState();
    }

    const attempt = await this.connection
      .getRepository(ctx, BarionPayment)
      .count({ where: { orderId: order.id } });

    const lines = await Promise.all(
      order.lines.map(async (line) => ({
        // The entity load carries no translations: the variant name column is
        // on the translation row, so resolve it for the request's language.
        name: this.translator.translate(line.productVariant, ctx).name,
        description: await lineConfigurationText(this.connection, ctx, line, ctx.languageCode),
        quantity: line.quantity,
        proratedLinePriceWithTax: line.proratedLinePriceWithTax,
      }))
    );

    const snapshot = orderSnapshot(order, lines, ctx.languageCode);
    // RedirectUrl echoes the origin the buyer started from (the multi-domain
    // rule: cookies are per-domain); the env base is the fallback for
    // non-HTTP callers. The landing page is the order page in the order's own
    // language; Barion appends the paymentId.
    const redirectOrigin = barionOriginFromRequest(ctx.req);
    const startOptions = {
      orderCode: order.code,
      attempt: attempt + 1,
      payeeEmail: this.payeeEmail(),
      brandName: brandNameForOrder(order.customFields.originDomain),
      redirectUrl: barionRedirectUrl(
        redirectOrigin ?? this.config.redirectBase,
        order.code,
        orderLanguage(order)
      ),
      callbackUrl: barionCallbackUrl(this.config.callbackBase),
    };

    const payable = payableIntent(order, paymentArrangement(order), snapshot, startOptions);

    const started = await this.client.startPayment(payable.request).catch((error: unknown) => {
      Logger.error(
        `A(z) ${order.code} rendelés Barion fizetésindítása meghiúsult: ${errorText(error)}`,
        LOG_CONTEXT
      );
      throw barionIntentFailed();
    });

    await this.connection.getRepository(ctx, BarionPayment).save(
      new BarionPayment({
        paymentId: started.paymentId,
        orderId: order.id,
        orderCode: order.code,
        sessionId: String(ctx.session?.id),
        status: "Processing",
        role: payable.role,
        amount: payable.amount,
        currencyCode: order.currencyCode,
        redirectOrigin: redirectOrigin ?? null,
      })
    );

    return { paymentId: started.paymentId, gatewayUrl: started.gatewayUrl };
  }

  async refundPayment(
    ctx: RequestContext,
    paymentId: string,
    totalMinorUnits: number
  ): Promise<void> {
    await executeBarionRefund(
      {
        readRow: (id) =>
          this.connection.getRepository(ctx, BarionPayment).findOne({ where: { paymentId: id } }),
        callGateway: (request) => this.client.refundPayment(request),
        recordInTransaction: (id, work) =>
          this.connection.withTransaction(ctx, async (txCtx) => {
            const repository = this.connection.getRepository(txCtx, BarionPayment);
            const locked = await repository
              .createQueryBuilder("barionPayment")
              .setLock("pessimistic_write")
              .where("barionPayment.paymentId = :paymentId", { paymentId: id })
              .getOne();

            await work(
              locked,
              async (nextRefundedMinorUnits) => {
                if (locked !== null) {
                  await repository.update(
                    { id: locked.id },
                    { refundedMinorUnits: nextRefundedMinorUnits }
                  );
                }
              },
              async (detail) => {
                if (locked !== null) {
                  await this.alertOwner(txCtx, locked, detail);
                }
              }
            );
          }),
      },
      paymentId,
      totalMinorUnits
    );
  }

  /**
   * The caller's unpaid Barion order: placed, parked in `ArrangingPayment`,
   * no live payment covering it, and anchored to the caller by an intent row
   * of their own session or their buyer record. The basket store renders it
   * once the active order is gone — the order leaves the basket only when the
   * payment settles (or the caller is not the one who started it).
   */
  async pendingOrderId(ctx: RequestContext): Promise<ID | null> {
    const rows = await this.pendingRows(ctx, {
      sessionId: String(ctx.session?.id ?? ""),
    });

    const sessionRow = this.latestPendingRow(rows);

    if (sessionRow !== undefined) {
      return sessionRow.orderId;
    }

    if (ctx.activeUserId === undefined) {
      return null;
    }

    const buyerRows = await this.pendingRows(ctx, {
      order: { customer: { user: { id: ctx.activeUserId } } },
    });

    const buyerRow = this.latestPendingRow(buyerRows);

    return buyerRow === undefined ? null : buyerRow.orderId;
  }

  /**
   * The pending order's payment methods, for the payment step's menu
   * (decision 10). The quoting runs in the ORDER's own channel: the session
   * may browse another storefront while its placed order is pending, and the
   * menu must offer what the order's channel offers — the same source the
   * placement and switch guards use.
   */
  async pendingOrderPaymentMethods(ctx: RequestContext): Promise<PaymentMethodQuote[]> {
    const orderId = await this.pendingOrderId(ctx);

    if (orderId === null) {
      return [];
    }

    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId },
    });

    if (order === null) {
      return [];
    }

    const orderChannelCtx = await this.requestContextService.create({
      apiType: "shop",
      channelOrToken: await loadOrderStorefrontChannel(this.connection, ctx, order.id),
    });

    return this.paymentMethodService.getEligiblePaymentMethods(orderChannelCtx, order);
  }

  /**
   * Only the newest intent row decides pendingness: it carries the order's
   * payment verdict, so a Switched row retires the pending basket even when
   * older Failed rows exist.
   */
  private latestPendingRow(rows: BarionPayment[]): BarionPayment | undefined {
    const latest = rows.at(0);

    return latest !== undefined && this.rowIsPending(latest) ? latest : undefined;
  }

  /**
   * The buyer gives up on the gateway payment and switches the pending order
   * to bank transfer: the intent rows close as "Switched" (the pending basket
   * and the Barion track end), and the owner's order note records the choice
   * — the díjbekérő is issued and the transfer is recorded manually while the
   * order sits in `ArrangingPayment` (ADR 0021 §6).
   */
  async switchPendingOrderToBankTransfer(
    ctx: RequestContext,
    orderCode: string,
    linkToken?: string | null
  ): Promise<ID> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: {
        payments: { refunds: true },
        customer: { user: true },
        shippingLines: { shippingMethod: true },
        // The guard reads the order's own channels: the emailed link's
        // holder can act from another storefront's session (ADR 0022
        // decision 10).
        channels: true,
      },
    });

    if (
      !order ||
      order.active ||
      (order.state !== "ArrangingPayment" && order.state !== "ArrangingAdditionalPayment") ||
      coveredByPayments(order)
    ) {
      throw barionOrderState();
    }

    if (!(await this.authorizedForOrder(ctx, order, linkToken))) {
      throw barionOrderState();
    }

    // The method must be assigned to the order's own channel (the owner's
    // dashboard decision) and the transfer pipeline must be able to settle
    // the currency — one rule for the placement guard and this switch
    // (bank-transfer-handler).
    if (!(await bankTransferAllowed(this.connection, ctx, order))) {
      throw new UserInputError(BANK_TRANSFER_UNAVAILABLE_MESSAGE);
    }

    if (order.state === "ArrangingPayment") {
      const latest = await this.latestIntentRow(ctx, order.id);

      if (latest?.status === "Switched") {
        throw barionOrderState();
      }
    } else if (await this.deficitBankTransferRequested(ctx, order)) {
      throw barionOrderState();
    }

    await this.connection
      .getRepository(ctx, BarionPayment)
      .update({ orderId: order.id, status: "Processing" }, { status: "Switched" });

    // The díjbekérő's amount is the arrangement's payable: the deposit for a
    // deferred variant, or the remaining deficit in ArrangingAdditionalPayment.
    // The invoicing service issues it from the demand event, and the IPN
    // records the arriving transfer.
    if (order.state === "ArrangingAdditionalPayment") {
      await this.orderService.addNoteToOrder(ctx, {
        id: order.id,
        note: DEFICIT_TRANSFER_NOTE,
        isPublic: false,
      });
    } else {
      const arrangement = paymentArrangement(order);
      const note =
        arrangement.kind === "deposit"
          ? `A vevő lemondta a Barion-előleg fizetését, és átutalást választott: a ${formatMoney(arrangement.deposit, order.currencyCode, "hu-HU")} előlegről díjbekérő megy ki automatikusan, a beérkező átutalást a Számlázz.hu értesítése rögzíti.`
          : "A vevő lemondta a Barion-fizetést, és átutalást választott: a díjbekérő automatikusan megy ki, a beérkező átutalást a Számlázz.hu értesítése rögzíti.";

      await this.orderService.addNoteToOrder(ctx, {
        id: order.id,
        note,
        isPublic: false,
      });
    }

    // The switch is where the buyer's bank-transfer choice becomes a
    // server-side fact: the demand seam's event hands the option's instrument
    // to the invoicing service (ADR 0021 §6).
    await this.eventBus.publish(new OrderDemandChosenEvent(order.code, bankTransferDemand));

    // The confirmation email went out with the Barion wording: the buyer
    // gets the transfer details now, once the owner's account is entered.
    if ((await loadTransferInstructions(this.connection, ctx, order, new Date())) !== null) {
      await this.eventBus.publish(new OrderSwitchedToTransferEvent(ctx, order.id));
    }

    return order.id;
  }

  async cancelPendingOrder(ctx: RequestContext, orderCode: string): Promise<boolean> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: {
        payments: { refunds: true },
        customer: { user: true },
      },
    });

    if (!order || order.active || order.state !== "ArrangingPayment" || coveredByPayments(order)) {
      throw barionOrderState();
    }

    if (!(await this.authorizedForOrder(ctx, order))) {
      throw barionOrderState();
    }

    const latest = await this.latestIntentRow(ctx, order.id);

    if (latest === null || latest.status === "Succeeded" || latest.status === "Switched") {
      throw barionOrderState();
    }

    const cancelled = await this.orderService.cancelOrder(ctx, {
      orderId: order.id,
      cancelShipping: true,
      reason: "A vevő megszakította a függőben lévő Barion fizetést és új rendelést indított.",
    });

    if (isGraphQlErrorResult(cancelled)) {
      Logger.warn(
        `A(z) ${order.code} függőben lévő Barion rendelés nem törölhető: ${cancelled.message}`,
        LOG_CONTEXT
      );
      throw barionOrderState();
    }

    return true;
  }

  private async latestIntentRow(ctx: RequestContext, orderId: ID): Promise<BarionPayment | null> {
    return this.connection.getRepository(ctx, BarionPayment).findOne({
      where: { orderId },
      order: { id: "DESC" },
    });
  }

  private pendingRows(
    ctx: RequestContext,
    where: FindOptionsWhere<BarionPayment>
  ): Promise<BarionPayment[]> {
    return this.connection.getRepository(ctx, BarionPayment).find({
      where,
      order: { id: "DESC" },
      relations: { order: { payments: true } },
    });
  }

  private rowIsPending(row: BarionPayment): boolean {
    const order = row.order;

    return (
      !order.active &&
      order.state === "ArrangingPayment" &&
      row.status !== "Succeeded" &&
      row.status !== "Switched" &&
      !coveredByPayments(order)
    );
  }

  /**
   * The caller may act on the order: it is the session that placed it, the
   * session's fresh placement (the pointer Vendure has not evicted yet), the
   * session already started an intent on it, the caller is the order's
   * registered buyer, the caller holds the order's emailed payment link
   * (any device), or the request carries the order page's order-scoped
   * session cookie for this order.
   */
  private async authorizedForOrder(
    ctx: RequestContext,
    order: Order,
    linkToken?: string | null
  ): Promise<boolean> {
    if (paymentLinkTokenMatches(this.linkSecret, order.code, linkToken)) {
      return true;
    }

    if (orderAccessCookieAuthorizes(ctx, order)) {
      return true;
    }

    if (
      ctx.session !== undefined &&
      order.customFields.placementSessionId === String(ctx.session.id)
    ) {
      return true;
    }

    if (
      ctx.session?.activeOrderId !== undefined &&
      String(ctx.session.activeOrderId) === String(order.id)
    ) {
      return true;
    }

    if (buyerMatches(ctx, order)) {
      return true;
    }

    const ownRow = await this.connection.getRepository(ctx, BarionPayment).exists({
      where: { orderId: order.id, sessionId: String(ctx.session?.id ?? "") },
    });

    return ownRow;
  }

  /**
   * How to pay the placed order by transfer, for whoever may act on it (the
   * placing session, its buyer, the emailed link's holder): null once the
   * order is paid or left the payable state, and for anyone else.
   */
  async transferInstructions(
    ctx: RequestContext,
    orderCode: string,
    linkToken?: string | null
  ): Promise<TransferInstructions | null> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: {
        payments: { refunds: true },
        customer: { user: true },
        shippingLines: { shippingMethod: true },
      },
    });

    if (
      !order ||
      order.active ||
      (order.state !== "ArrangingPayment" && order.state !== "ArrangingAdditionalPayment")
    ) {
      return null;
    }

    if (!(await this.authorizedForOrder(ctx, order, linkToken))) {
      return null;
    }

    if (order.state === "ArrangingPayment") {
      const switched = (await this.latestIntentRow(ctx, order.id))?.status === "Switched";

      if (order.customFields.paymentChoice !== "bank-transfer" && !switched) {
        return null;
      }
    } else if (!(await this.deficitBankTransferRequested(ctx, order))) {
      return null;
    }

    return loadTransferInstructions(this.connection, ctx, order, new Date());
  }

  private async deficitBankTransferRequested(ctx: RequestContext, order: Order): Promise<boolean> {
    if ((await findUnsatisfiedDijbekero(this.connection, ctx, order)) !== null) {
      return true;
    }

    const entries = await this.connection.getRepository(ctx, OrderHistoryEntry).find({
      where: {
        order: { id: order.id },
        type: In([HistoryEntryType.ORDER_STATE_TRANSITION, HistoryEntryType.ORDER_NOTE]),
      },
      order: { id: "DESC" },
    });

    for (const entry of entries) {
      if (entry.type === HistoryEntryType.ORDER_STATE_TRANSITION) {
        const parsed = TransitionToSchema.safeParse(entry.data);

        if (parsed.success && parsed.data.to === "ArrangingAdditionalPayment") {
          return false;
        }

        continue;
      }

      const note = OrderNoteSchema.safeParse(entry.data);

      if (note.success && note.data.note === DEFICIT_TRANSFER_NOTE) {
        return true;
      }
    }

    return false;
  }

  /**
   * The confirmation page's poll: our DB only (never a Barion re-query per
   * poll — the 429 rule), and only for the session that created the intent,
   * the order's own registered buyer, or the holder of the emailed link.
   */
  async paymentStatus(
    ctx: RequestContext,
    orderCode: string,
    linkToken?: string | null
  ): Promise<BarionPaymentStatusResult> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: { customer: { user: true }, payments: true, channels: true },
    });

    if (!order) {
      return { paymentId: null, status: "Processing", currencyCode: null, bankTransfer: null };
    }

    const row = await this.connection
      .getRepository(ctx, BarionPayment)
      .findOne({ where: { orderId: order.id }, order: { id: "DESC" } });

    const linked = paymentLinkTokenMatches(this.linkSecret, order.code, linkToken);

    if (
      !row ||
      !(linked || accessible(ctx, order, row) || orderAccessCookieAuthorizes(ctx, order))
    ) {
      return { paymentId: null, status: "Processing", currencyCode: null, bankTransfer: null };
    }

    return {
      paymentId: row.paymentId,
      status: row.status,
      currencyCode: order.currencyCode,
      bankTransfer: await bankTransferAllowed(this.connection, ctx, order),
    };
  }

  /**
   * The reconciliation sweep: BarionPayment rows stuck in `Processing` past
   * the age threshold get one fresh gateway re-query each and the same
   * convergence the callback job runs — a lost callback never strands the
   * payment. Switched rows are re-checked too, but only while their gateway
   * payment could still be paid (the window plus a margin), so money paid on
   * an abandoned tab is caught without re-querying them forever. The caller
   * controls the threshold (the scheduled task passes the default); the
   * batch is capped and paced, and a failed re-query is logged and dropped,
   * never retried in-run — the next run re-queries it.
   */
  async sweepStalledPayments(ctx: RequestContext, olderThan: Date): Promise<void> {
    const switchedSince = new Date(olderThan.getTime() - SWITCHED_RECHECK_MS);
    const rows = await this.connection.getRepository(ctx, BarionPayment).find({
      where: [
        { status: "Processing", createdAt: LessThan(olderThan) },
        { status: "Switched", createdAt: Between(switchedSince, olderThan) },
      ],
      order: { id: "ASC" },
      take: SWEEP_BATCH_LIMIT,
    });

    for (const [index, row] of rows.entries()) {
      if (index > 0) {
        await sleep(SWEEP_PACING_MS);
      }

      await this.sweepRow(row);
    }
  }

  private async sweepRow(row: BarionPayment): Promise<void> {
    // A re-read guards the race with the callback queue: a job may have
    // converged the row between the walk and this query.
    const fresh = await this.connection.rawConnection
      .getRepository(BarionPayment)
      .findOne({ where: { paymentId: row.paymentId } });

    if (!fresh || !awaitsGatewayVerdict(fresh.status)) {
      return;
    }

    const state = await this.requeryState(row.paymentId).catch(() => {
      // Barion answers 429 for 5 s per paymentId after a query: the sweep
      // never waits it out, the next run re-queries the row.
      Logger.warn(
        `A(z) ${row.paymentId} Barion lekérdezés korlátozva (429) — a következő egyeztetés újrakérdezi.`,
        LOG_CONTEXT
      );
      return null;
    });

    if (state === null) {
      return;
    }

    await this.reconcilePayment(fresh, state);
  }

  /** The controller's fast path: validate, enqueue, answer — inside the 15 s budget. */
  async acceptCallback(paymentIdRaw: string | undefined): Promise<void> {
    const parsed = CALLBACK_PAYMENT_ID_SCHEMA.safeParse(paymentIdRaw);

    if (!parsed.success) {
      return;
    }

    const row = await this.connection.rawConnection.getRepository(BarionPayment).findOne({
      where: { paymentId: parsed.data },
    });

    // An unknown id resolves to nothing: the callback signal is not trusted, only used.
    if (!row) {
      Logger.warn(`Barion callback unknown paymentId (${parsed.data}).`, LOG_CONTEXT);
      return;
    }

    if (!this.callbackQueue) {
      throw new Error("A Barion callback sor még nem áll rendelkezésre.");
    }

    // A failed job is retried by the queue; a 429-failed re-query must not be lost.
    await this.callbackQueue.add({ paymentId: parsed.data }, { retries: 2 });
  }

  /**
   * One re-query per callback, branching on the authoritative PaymentState:
   * Succeeded records the payment through the admin-ctx handler path (the
   * Mollie pattern); Failed/Expired mark the row, no payment.
   */
  private async processCallback({ paymentId }: { paymentId: string }): Promise<void> {
    const row = await this.connection.rawConnection
      .getRepository(BarionPayment)
      .findOne({ where: { paymentId } });

    if (!row) {
      return;
    }

    if (!awaitsGatewayVerdict(row.status)) {
      return;
    }

    const state = await this.requeryState(paymentId);

    if (state === null) {
      return;
    }

    await this.reconcilePayment(row, state);
  }

  /**
   * The one convergence (ADR 0021 §5): a `BarionPayment` row plus a fresh
   * gateway state converge the DB row, the recorded Payment and the order
   * state to reality — idempotently. The callback job, the reconciliation
   * sweep and later consumers all call this.
   */
  async reconcilePayment(row: BarionPayment, state: BarionPaymentState): Promise<void> {
    const plan = barionReconcilePlan(row.status, state.status);

    if (plan.kind === "none") {
      return;
    }

    if (plan.kind === "mark") {
      Logger.warn(
        `A(z) ${row.orderCode} rendelés Barion fizetése ${plan.status} lett (${row.paymentId}).`,
        LOG_CONTEXT
      );
      await this.updateStatus(row.paymentId, plan.status);
      return;
    }

    await this.recordSucceededPayment(row, state);
  }

  /**
   * The authoritative re-query: fresh PaymentState through the client seam.
   * A rate limit propagates to the caller (the callback job retries it); any
   * other failure is logged and answers nothing.
   */
  private async requeryState(paymentId: string): Promise<BarionPaymentState | null> {
    try {
      return await this.client.getPaymentState(paymentId);
    } catch (error: unknown) {
      if (error instanceof BarionError && error.failure.kind === "rateLimited") {
        throw error;
      }

      Logger.error(
        `A(z) ${paymentId} Barion fizetés állapota nem kérdezhető le: ${errorText(error)}`,
        LOG_CONTEXT
      );
      return null;
    }
  }

  private async recordSucceededPayment(
    row: BarionPayment,
    state: BarionPaymentState
  ): Promise<void> {
    const ctx = await this.jobContext();

    await this.connection.withTransaction(ctx, async (txCtx) => {
      const order = await this.connection
        .getRepository(txCtx, Order)
        .findOne({ where: { id: row.orderId }, relations: { payments: { refunds: true } } });

      const plan = barionSettlePlan(order, row.role, row.paymentId);

      if (plan.kind === "missingOrder") {
        Logger.error(
          `A(z) ${row.orderCode} Barion-fizetéses rendelés eltűnt (${String(row.orderId)}).`,
          LOG_CONTEXT
        );
        return;
      }

      if (plan.kind === "duplicate") {
        // A repeated callback (or the sweep racing it): already on the order.
        await this.updateStatus(row.paymentId, "Succeeded");
        return;
      }

      if (plan.kind === "notNeeded" || plan.kind === "unrecordableState") {
        // The money is real but the order takes no more of it: the row comes
        // to rest (no re-query loop) and the owner refunds it in Barion.
        if (await this.claimVerdict(txCtx, row.paymentId)) {
          await this.alertOwner(
            txCtx,
            row,
            plan.kind === "notNeeded"
              ? `A(z) ${row.orderCode} rendelés ezt a Barion-fizetést már nem várta (állapota: ${plan.orderState}, a fizetendő már rögzítve van) — a vevő kétszer fizetett: ${this.amountText(row)}, Barion azonosító: ${row.paymentId}. Az összeget térítsd vissza a Barion felületén.`
              : `A(z) ${row.orderCode} rendelés ${plan.orderState} állapotban van, a beérkezett Barion-fizetés nem rögzíthető rá: ${this.amountText(row)}, Barion azonosító: ${row.paymentId}. Ellenőrizd, és szükség esetén térítsd vissza a Barion felületén.`
          );
        }

        return;
      }

      const result = await this.orderService.addPaymentToOrder(txCtx, plan.order.id, {
        method: BARION_PAYMENT_METHOD_CODE,
        metadata: BarionPaymentMetadataSchema.parse({
          role: row.role,
          barionPaymentId: row.paymentId,
          amount: row.amount,
          currencyCode: row.currencyCode,
          barionStatus: state.status,
        }),
      });

      if (isGraphQlErrorResult(result)) {
        throw new Error(
          `A(z) ${row.orderCode} rendelés Barion fizetésének rögzítése meghiúsult: ${result.message}`
        );
      }

      // A deposit-role payment leaves the un-shippable ArrangingPayment: the
      // deposit is on the order, the branch proceeds (ADR 0021 §4). The
      // payment-method-agnostic rule: every deposit is equivalent, whoever
      // recorded it. A deficit payment rides the unsettled increase
      // modifications and settles the covered order — the payment process
      // never transitions out of ArrangingAdditionalPayment on its own.
      if (plan.deposit) {
        const transition = await this.orderService.transitionToState(
          txCtx,
          plan.order.id,
          "DepositPaid"
        );

        if (isGraphQlErrorResult(transition)) {
          throw new Error(
            `A(z) ${row.orderCode} rendelés nem mozdítható DepositPaid-ba: ${transition.message}`
          );
        }
      } else if (plan.order.state === "ArrangingAdditionalPayment") {
        await this.settleRecordedDeficit(txCtx, plan.order.id, row.paymentId);
      }

      await this.connection
        .getRepository(txCtx, BarionPayment)
        .update({ paymentId: row.paymentId }, { status: "Succeeded" });

      // The buyer switched to transfer, then paid the abandoned gateway
      // payment anyway: the card money settled the order, and the invoicing
      // service deletes the díjbekérő the switch issued.
      if (row.status === "Switched") {
        await this.alertOwner(
          txCtx,
          row,
          `A vevő az átutalásra váltás után mégis kártyával fizetett a(z) ${row.orderCode} rendelésnél: ${this.amountText(row)}, Barion azonosító: ${row.paymentId} — a fizetés rögzítve. A kiküldött díjbekérőt a rendszer törli a Számlázz.hu-ban; ha az átutalás is beérkezik, az egyik összeget térítsd vissza.`
        );
      }
    });
  }

  /**
   * The recorded deficit payment rides the unsettled increase modifications
   * (the dashboard's manual recording attaches them the same way) and settles
   * the covered order — the payment process never transitions out of
   * `ArrangingAdditionalPayment` on its own. A still-uncovered order (a
   * stale, smaller gateway payment) keeps collecting: the buyer starts the
   * next deficit intent.
   */
  private async settleRecordedDeficit(
    ctx: RequestContext,
    orderId: ID,
    paymentId: string
  ): Promise<void> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId },
      relations: { payments: { refunds: true } },
    });

    if (order === null) {
      return;
    }

    const payment = order.payments.find((candidate) => candidate.transactionId === paymentId);

    if (payment !== undefined) {
      const modifications = await this.connection.getRepository(ctx, OrderModification).find({
        where: { order: { id: order.id } },
        relations: { payment: true, refund: true },
      });
      const unsettledIncreases = modifications.filter(
        (modification) => !modification.isSettled && modification.priceChange > 0
      );

      if (
        unsettledIncreases.length > 0 &&
        unsettledIncreases.reduce((sum, modification) => sum + modification.priceChange, 0) ===
          payment.amount
      ) {
        for (const modification of unsettledIncreases) {
          modification.payment = payment;
          await this.connection.getRepository(ctx, OrderModification).save(modification);
        }
      }
    }

    if (totalCoveredByPayments(order) < order.totalWithTax) {
      return;
    }

    const transition = await this.orderService.transitionToState(ctx, order.id, "PaymentSettled");

    if (isGraphQlErrorResult(transition)) {
      throw new Error(
        `A(z) ${order.code} rendelés pótfizetése rögzült, de nem mozdítható PaymentSettled-be: ${transition.message}`
      );
    }
  }

  /**
   * Moves a row still awaiting a gateway verdict to Succeeded, exactly once:
   * the callback and the sweep may both reach the same payment, and only the
   * one that moves the row tells the owner.
   */
  private async claimVerdict(ctx: RequestContext, paymentId: string): Promise<boolean> {
    const result = await this.connection
      .getRepository(ctx, BarionPayment)
      .update({ paymentId, status: In(["Processing", "Switched"]) }, { status: "Succeeded" });

    return result.affected === 1;
  }

  /** A private order note and the owner's email: Barion money the owner has to act on. */
  private async alertOwner(ctx: RequestContext, row: BarionPayment, detail: string): Promise<void> {
    Logger.warn(detail, LOG_CONTEXT);
    await this.orderService.addNoteToOrder(ctx, { id: row.orderId, note: detail, isPublic: false });
    await this.eventBus.publish(
      new BarionAlertEvent(ctx, String(row.orderId), row.orderCode, detail)
    );
  }

  private amountText(row: BarionPayment): string {
    return formatMoney(row.amount, row.currencyCode, "hu-HU");
  }

  private async updateStatus(paymentId: string, status: BarionStatus): Promise<void> {
    await this.connection.rawConnection
      .getRepository(BarionPayment)
      .update({ paymentId }, { status });
  }

  private payeeEmail(): string {
    if (this.config.mode === "test" || this.config.mode === "live") {
      return this.config.payeeEmail;
    }

    return "bolt@babasarok.test";
  }

  private async jobContext(): Promise<RequestContext> {
    const defaultChannel = await this.channelService.getDefaultChannel();

    return this.requestContextService.create({ apiType: "admin", channelOrToken: defaultChannel });
  }

  /**
   * Create-if-missing, never overwritten (the delivery-seed pattern): the
   * owner edits the method in the dashboard afterwards. No eligibility
   * checker — the default says eligible.
   */
  private async seedPaymentMethod(): Promise<void> {
    const runner = this.connection.rawConnection.createQueryRunner();

    await runner.connect();
    await runner.query("select pg_advisory_lock($1)", [SEED_LOCK_KEY]);

    try {
      const ctx = await this.requestContextService.create({ apiType: "admin" });
      const existing = await this.connection
        .getRepository(ctx, PaymentMethod)
        .findOne({ where: { code: BARION_PAYMENT_METHOD_CODE }, withDeleted: true });

      if (existing !== null) {
        return;
      }

      await this.paymentMethodService.create(ctx, {
        code: BARION_PAYMENT_METHOD_CODE,
        enabled: this.config.mode !== "disabled",
        handler: { code: BARION_PAYMENT_METHOD_CODE, arguments: [] },
        translations: [
          {
            languageCode: LanguageCode.hu,
            name: "Barion fizetés",
            description: "Bankkártyás fizetés a Barion Smart Gatewayen",
          },
        ],
      });
    } finally {
      await runner.query("select pg_advisory_unlock($1)", [SEED_LOCK_KEY]);
      await runner.release();
    }
  }

  private async assignPaymentMethodToEurChannel(): Promise<void> {
    await withSetupSeedLock(this.connection, async () => {
      const ctx = await this.requestContextService.create({ apiType: "admin" });
      const channel = await this.connection.getRepository(ctx, Channel).findOne({
        where: { code: STOREFRONTS.eur.channel.code },
      });

      if (channel === null) {
        return;
      }

      const paymentMethod = await this.connection.getRepository(ctx, PaymentMethod).findOne({
        where: { code: BARION_PAYMENT_METHOD_CODE },
        relations: { channels: true },
      });

      if (
        paymentMethod === null ||
        paymentMethod.channels.some((assigned) => assigned.id === channel.id)
      ) {
        return;
      }

      await this.channelService.assignToChannels(ctx, PaymentMethod, paymentMethod.id, [
        channel.id,
      ]);
    });
  }
}

function barionOrderState(): UserInputError {
  return new UserInputError(encodeRefusal({ code: "BARION_ORDER_STATE" }));
}

function barionIntentFailed(): UserInputError {
  return new UserInputError(encodeRefusal({ code: "BARION_INTENT_FAILED" }));
}

/**
 * The intent's own session (the confirmation page's session) or the order's
 * registered buyer. Nobody else's order code resolves to anything.
 */
function accessible(ctx: RequestContext, order: Order, row: BarionPayment): boolean {
  if (String(ctx.session?.id ?? "") === row.sessionId) {
    return true;
  }

  return buyerMatches(ctx, order);
}

/** The order's registered buyer is the caller. */
function buyerMatches(ctx: RequestContext, order: Order): boolean {
  const ownerUserId = order.customer?.user?.id;

  return (
    ownerUserId !== undefined &&
    ctx.activeUserId !== undefined &&
    String(ownerUserId) === String(ctx.activeUserId)
  );
}

function orderSnapshot(
  order: Order,
  lines: {
    name: string;
    description: string | null;
    quantity: number;
    proratedLinePriceWithTax: number;
  }[],
  languageCode: string
): BarionOrderSnapshot {
  const customer = order.customer;
  const fullName = customer ? `${customer.lastName} ${customer.firstName}`.trim() : "";
  const shippingAddress = order.shippingAddress;

  return {
    code: order.code,
    currencyCode: order.currencyCode,
    languageCode,
    totalWithTax: order.totalWithTax,
    shippingWithTax: order.shippingWithTax,
    lines,
    customer: customer
      ? {
          emailAddress: customer.emailAddress,
          fullName,
          phoneNumber: customer.phoneNumber,
        }
      : null,
    shippingAddress: {
      fullName: shippingAddress.company || fullName,
      countryCode: shippingAddress.countryCode ?? "",
      city: shippingAddress.city ?? "",
      street: shippingAddress.streetLine1 ?? "",
      ...(shippingAddress.streetLine2 ? { street2: shippingAddress.streetLine2 } : {}),
      zipCode: shippingAddress.postalCode ?? "",
    },
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The order's outstanding deficit, refund-adjusted — the `ArrangingAdditionalPayment` exit guard's own arithmetic. */
function deficitOf(order: Order): number {
  return order.totalWithTax - totalCoveredByPayments(order);
}

/** What the gateway charges for one intent: the request, its amount and the recorded role. */
interface PayableIntent {
  request: BarionStartPaymentRequest;
  amount: number;
  role: "full" | "deposit" | "additional";
}

/**
 * The arrangement decides what the gateway charges (ADR 0021 §1): the full
 * total for a prepay variant, the deposit alone for a deferred one, the
 * outstanding deficit for an order collecting the money a modification
 * raised. Unique per attempt: a retried payment after a failure gets its own
 * id; the client derives the gateway request id from the order code + attempt.
 */
function payableIntent(
  order: Order,
  arrangement: PaymentArrangement,
  snapshot: BarionOrderSnapshot,
  options: {
    orderCode: string;
    attempt: number;
    payeeEmail: string;
    redirectUrl: string;
    callbackUrl: string;
    brandName: string;
  }
): PayableIntent {
  if (order.state === "ArrangingAdditionalPayment") {
    const deficit = deficitOf(order);

    return {
      request: barionAdditionalPaymentStartRequest(snapshot, deficit, options),
      amount: deficit,
      role: "additional",
    };
  }

  if (arrangement.kind === "deposit") {
    return {
      request: barionDepositStartRequest(snapshot, arrangement.deposit, options),
      amount: arrangement.deposit,
      role: "deposit",
    };
  }

  return {
    request: barionStartRequest(snapshot, options),
    amount: order.totalWithTax,
    role: "full",
  };
}
