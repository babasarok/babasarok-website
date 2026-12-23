import { Inject, Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import {
  ChannelService,
  EventBus,
  JobQueueService,
  LanguageCode,
  Logger,
  Order,
  OrderHistoryEntry,
  OrderModification,
  OrderService,
  OrderStateTransitionEvent,
  Payment,
  Refund,
  RefundLine,
  RefundStateTransitionEvent,
  RequestContext,
  RequestContextService,
  totalCoveredByPayments,
  TransactionalConnection,
  translateEntity,
} from "@vendure/core";
import type { InjectionToken } from "@nestjs/common";
import type { ID, JobQueue } from "@vendure/core";
import { In, IsNull } from "typeorm";
import { z } from "zod";
import { BANK_TRANSFER_DEADLINE_DAYS, bankTransferAllowed } from "../../bank-transfer-handler";
import { paymentArrangement } from "../../shared/arrangement";
import { VENDURE_LANGUAGE_CODES } from "../../language-codes";
import { brandNameForOrder } from "../../shared/brand";
import { orderLanguage } from "../../shared/messages";
import { loadTransferInstructions } from "../bank-transfer/load-transfer-instructions";
import { OrderSwitchedToTransferEvent } from "../bank-transfer/order-switched-to-transfer-event";
import { OrderDemandChosenEvent } from "./order-demand-chosen-event";
import { buildStornoXml } from "./storno-xml";
import {
  increaseCorrectionLine,
  refundCorrectionLines,
  refundDocumentKind,
  type RefundCorrectionModification,
} from "./refund-document";
import {
  COD_FIZMOD,
  deadlineIn,
  demandJobData,
  depositLine,
  deficitLine,
  fizmodForMethod,
  invoiceBuyer,
  isInvoiceSkipped,
  isoDate,
  modifiedInLastModifyingSession,
  orderInvoiceLines,
  settledDocumentKind,
  transitionJobData,
  buyerAddress,
  withdrawsDijbekero,
  vatPercentOf,
  type IssueJobData,
  type OrderLineSlice,
} from "./invoice-request";
import {
  buildInvoiceXml,
  type InvoiceBuyer,
  type InvoiceKind,
  type InvoiceLine,
  type InvoiceRequest,
} from "./invoice-xml";
import { IssuedDocument } from "./issued-document.entity";
import {
  asksToRetryLater,
  isDuplicateOrderNumber,
  PRO_FORMA_NOT_FOUND,
  type AgentDocumentFailure,
  type SzamlazzAgent,
} from "./szamlazz-agent";
import { paymentsRecordedFrom } from "./reconciliation";
import { SzamlazzFlagEvent } from "./szamlazz-flag-event";
import { SzamlazzBusy, SzamlazzTransportError } from "./retry-later";
import type { SzamlazzConfig } from "./szamlazz-config";
import { invoiceVat, orderVatMode, type InvoiceVat, type VatMode } from "../tax/vat-mode";
import { standardVatRateForChannelDefaultZone } from "../tax/standard-vat-rate";
import { loadOrderStorefrontChannel } from "../storefront/order-storefront-channel";

export const SZAMLAZZ_AGENT: InjectionToken<SzamlazzAgent> = Symbol("SZAMLAZZ_AGENT");

export const SZAMLAZZ_CONFIG: InjectionToken<SzamlazzConfig> = Symbol("SZAMLAZZ_CONFIG");

/**
 * Whether the event hooks fire. With a key configured they always do; without
 * one, the in-process fake serves so the flow stays visible and testable
 * (local dev, the integration suite) — only production without a key sleeps,
 * because a fired document there would be a fake row claiming a real
 * Számlázz.hu number.
 */
export const INVOICING_FIRING: InjectionToken<boolean> = Symbol("INVOICING_FIRING");

const LOG_CONTEXT = "InvoicingService";

const ISSUE_QUEUE_NAME = "issue-invoice";

const REFUND_QUEUE_NAME = "refund-document";

const WITHDRAW_QUEUE_NAME = "withdraw-dijbekero";

const REISSUE_QUEUE_NAME = "reissue-dijbekero";

const REISSUE_DEFICIT_QUEUE_NAME = "reissue-deficit-dijbekero";

interface ReissueJobData {
  orderCode: string;
}

const REISSUE_JOB_SCHEMA = z.object({
  orderCode: z.string().min(1).max(64),
});

interface WithdrawJobData {
  orderCode: string;
  toState: "Cancelled" | "DepositPaid" | "PaymentSettled";
}

const WITHDRAW_JOB_SCHEMA = z.object({
  orderCode: z.string().min(1).max(64),
  toState: z.enum(["Cancelled", "DepositPaid", "PaymentSettled"]),
});

interface RefundJobData {
  orderCode: string;
  refundId: number;
}

const REFUND_JOB_SCHEMA = z.object({
  orderCode: z.string().min(1).max(64),
  refundId: z.number().int().positive(),
});

const ISSUE_JOB_SCHEMA = z.object({
  orderCode: z.string().min(1).max(64),
  kind: z.enum(["szamla", "dijbekero", "elolegszamla", "vegszamla"]),
  fizmod: z.string().min(1).max(50).optional(),
  deadlineDays: z.number().int().min(1).max(60).optional(),
  notifyTransfer: z.boolean().optional(),
});

/** Számlázz.hu guidance: at most 5 attempts for the same request, never a loop. */
const MAX_ATTEMPTS = 5;

/**
 * A committed fact the document needs (the order's payments, the issued
 * előlegszámla) was not readable yet — the queue retries inside its own
 * attempt budget.
 */
class DocumentNotReady extends Error {}

/** The job's place in its retry budget: the last attempt reports instead of retrying. */
interface JobAttempt {
  last: boolean;
}

function attemptOf(job: { attempts: number; retries: number }): JobAttempt {
  return { last: job.attempts > job.retries };
}

/**
 * TypeORM's bigint columns read back as strings (the pg driver's int8
 * handling) though the entity types them number — the read converts.
 */
function documentAmountOf(row: Pick<IssuedDocument, "amount">): number {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- the runtime type is the bigint column's string
  return Number(row.amount);
}

const DOCUMENT_NAMES: Record<InvoiceKind, string> = {
  szamla: "számla",
  dijbekero: "díjbekérő",
  elolegszamla: "előlegszámla",
  vegszamla: "végszámla",
  helyesbito: "helyesbítő számla",
};

/** The documents whose amounts carry the order's settled money (the paid increase's correction reads them). */
const SETTLEMENT_KINDS = new Set(["szamla", "vegszamla", "helyesbito"]);

const TIPUS_BY_KIND: Record<InvoiceKind, string> = {
  szamla: "SZ",
  dijbekero: "D",
  elolegszamla: "ES",
  vegszamla: "VS",
  helyesbito: "HS",
};

function withdrawalReason(toState: WithdrawJobData["toState"]): string {
  if (toState === "Cancelled") {
    return "a rendelést törölték";
  }

  return "a rendelést nem átutalással fizették ki";
}

interface ResolvedDocument {
  kind: InvoiceKind;
  elolegszamlaNumber?: string;
}

/**
 * Fires the Számlázz.hu documents on the payment events (ADR 0021 §6). The
 * events only enqueue: the job re-reads the order, issues through the Agent
 * and records the IssuedDocument row. Issuance is idempotent per (order code,
 * kind) — the Agent's own rendelesSzam duplicate protection is the second
 * layer. In production without a configured key the hooks sleep entirely.
 */
@Injectable()
export class InvoicingService implements OnApplicationBootstrap {
  private issueQueue: JobQueue<IssueJobData> | null = null;

  private refundQueue: JobQueue<RefundJobData> | null = null;

  private withdrawQueue: JobQueue<WithdrawJobData> | null = null;

  private reissueQueue: JobQueue<ReissueJobData> | null = null;

  private reissueDeficitQueue: JobQueue<ReissueJobData> | null = null;

  constructor(
    private readonly connection: TransactionalConnection,
    private readonly eventBus: EventBus,
    private readonly jobQueueService: JobQueueService,
    private readonly requestContextService: RequestContextService,
    private readonly channelService: ChannelService,
    private readonly orderService: OrderService,
    @Inject(SZAMLAZZ_AGENT) private readonly agent: SzamlazzAgent,
    @Inject(SZAMLAZZ_CONFIG) private readonly config: SzamlazzConfig,
    @Inject(INVOICING_FIRING) private readonly firing: boolean
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.issueQueue = await this.jobQueueService.createQueue({
      name: ISSUE_QUEUE_NAME,
      process: async (job) => {
        await this.issueDocument(ISSUE_JOB_SCHEMA.parse(job.data), attemptOf(job));
      },
    });

    this.refundQueue = await this.jobQueueService.createQueue({
      name: REFUND_QUEUE_NAME,
      process: async (job) => {
        await this.issueRefundDocument(REFUND_JOB_SCHEMA.parse(job.data), attemptOf(job));
      },
    });

    this.withdrawQueue = await this.jobQueueService.createQueue({
      name: WITHDRAW_QUEUE_NAME,
      process: async (job) => {
        await this.withdrawDijbekero(WITHDRAW_JOB_SCHEMA.parse(job.data), attemptOf(job));
      },
    });

    this.reissueQueue = await this.jobQueueService.createQueue({
      name: REISSUE_QUEUE_NAME,
      process: async (job) => {
        await this.reissueDijbekero(REISSUE_JOB_SCHEMA.parse(job.data), attemptOf(job));
      },
    });

    this.reissueDeficitQueue = await this.jobQueueService.createQueue({
      name: REISSUE_DEFICIT_QUEUE_NAME,
      process: async (job) => {
        await this.reissueDeficitDijbekero(REISSUE_JOB_SCHEMA.parse(job.data), attemptOf(job));
      },
    });

    this.eventBus.ofType(OrderStateTransitionEvent).subscribe((event) => {
      this.handleTransition(event);
    });

    this.eventBus.ofType(OrderDemandChosenEvent).subscribe((event) => {
      this.handleDemandChosen(event);
    });

    this.eventBus.ofType(RefundStateTransitionEvent).subscribe((event) => {
      this.handleRefundSettled(event);
    });
  }

  /** The hooks: the events only enqueue, and never in production without a key. */
  handleTransition(event: OrderStateTransitionEvent): void {
    if (!this.firing) {
      return;
    }

    if (event.fromState === "Modifying" && event.toState === "ArrangingPayment") {
      void this.enqueueReissueDijbekero({ orderCode: event.order.code });
      return;
    }

    if (event.fromState === "Modifying" && event.toState === "ArrangingAdditionalPayment") {
      void this.enqueueReissueDeficitDijbekero({ orderCode: event.order.code });
      return;
    }

    const toState = WITHDRAW_JOB_SCHEMA.shape.toState.safeParse(event.toState);

    if (toState.success) {
      void this.enqueueWithdraw({ orderCode: event.order.code, toState: toState.data });
    }

    const data = transitionJobData(event.toState, event.order.code);

    if (data === null) {
      return;
    }

    void this.enqueue(data);
  }

  handleDemandChosen(event: OrderDemandChosenEvent): void {
    if (!this.firing) {
      return;
    }

    const data = demandJobData(event.orderCode, event.instrument);

    if (data === null) {
      return;
    }

    void this.enqueue(data);
  }

  /**
   * The refund hook (ADR 0021 §7): only the money's arrival (Refund →
   * Settled) fires the document follow-up — a refund's creation moves the
   * money (or stays Pending for the owner's bank-transfer settle) and issues
   * nothing. The event only carries the ids; the job re-reads everything.
   */
  handleRefundSettled(event: RefundStateTransitionEvent): void {
    if (!this.firing || event.toState !== "Settled") {
      return;
    }

    void this.enqueueRefund({ orderCode: event.order.code, refundId: Number(event.refund.id) });
  }

  /**
   * The enqueue seam the refund hook uses; the integration suite fires the
   * hook's shape through it too (the fake Agent serves whatever issues).
   */
  async enqueueRefund(data: RefundJobData): Promise<void> {
    if (!this.refundQueue) {
      throw new Error("A visszatérítési sor még nem áll rendelkezésre.");
    }

    await this.refundQueue.add(data, { retries: MAX_ATTEMPTS - 1 });
  }

  /**
   * The enqueue seam the hooks use; the integration suite fires the hooks'
   * shapes through it too (the fake Agent serves whatever issues).
   */
  async enqueue(data: IssueJobData): Promise<void> {
    if (!this.issueQueue) {
      throw new Error("A számlázási sor még nem áll rendelkezésre.");
    }

    await this.issueQueue.add(data, { retries: MAX_ATTEMPTS - 1 });
  }

  async enqueueReissueDijbekero(data: ReissueJobData): Promise<void> {
    if (!this.reissueQueue) {
      throw new Error("A díjbekérő-újrakiállítási sor még nem áll rendelkezésre.");
    }

    await this.reissueQueue.add(data, { retries: MAX_ATTEMPTS - 1 });
  }

  async enqueueReissueDeficitDijbekero(data: ReissueJobData): Promise<void> {
    if (!this.reissueDeficitQueue) {
      throw new Error("A pótdíjbekérő-újrakiállítási sor még nem áll rendelkezésre.");
    }

    await this.reissueDeficitQueue.add(data, { retries: MAX_ATTEMPTS - 1 });
  }

  private async reissueDijbekero(data: ReissueJobData, attempt: JobAttempt): Promise<void> {
    const ctx = await this.jobContext();
    const order = await this.loadOrder(ctx, data.orderCode);

    if (!order || order.state !== "ArrangingPayment") {
      return;
    }

    const open = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode: order.code, kind: "dijbekero", withdrawnAt: IsNull() },
      order: { issuedAt: "DESC" },
    });

    if (open.length === 0) {
      return;
    }

    if (!(await this.wasModifiedInLastSession(ctx, order.id))) {
      return;
    }

    const arrangement = paymentArrangement(order);

    if (
      arrangement.kind === "deposit" &&
      open.every((dijbekero) => documentAmountOf(dijbekero) === arrangement.deposit)
    ) {
      return;
    }

    await this.runWithFinalAlert(ctx, order, "a díjbekérő újrakiállítását", attempt, async () => {
      for (const dijbekero of open) {
        const what = `a(z) ${dijbekero.documentNumber} díjbekérő törlését`;
        const response = await this.callAgent(ctx, order, what, attempt, () =>
          this.agent.deleteProForma({
            agentKey: this.agentKey(),
            documentNumber: dijbekero.documentNumber,
          })
        );

        if (response === undefined) {
          return;
        }

        if (!response.ok && response.errorCode !== PRO_FORMA_NOT_FOUND) {
          await this.reportRefusal(ctx, order, what, response, attempt);
          return;
        }

        await this.connection
          .getRepository(ctx, IssuedDocument)
          .update({ id: dijbekero.id }, { withdrawnAt: new Date() });

        await this.orderService.addNoteToOrder(ctx, {
          id: order.id,
          note: `A(z) ${dijbekero.documentNumber} díjbekérőt a rendszer törölte a Számlázz.hu-ban, mert a rendelést módosították.`,
          isPublic: false,
        });
      }

      await this.enqueue({
        orderCode: order.code,
        kind: "dijbekero",
        fizmod: open[0].fizmod,
        deadlineDays: BANK_TRANSFER_DEADLINE_DAYS,
        notifyTransfer: true,
      });
    });
  }

  /**
   * The deficit states' re-issue (the parked-order re-issue machinery's
   * mirror): a raise on an order whose delta díjbekérő is still open
   * withdraws the stale demand and issues a fresh one for the new deficit —
   * idempotency for `dijbekero` treats satisfied (transfer-paid) díjbekérők
   * as the owner's kept pairing records and blocks only on an unpaid one.
   */
  private async reissueDeficitDijbekero(data: ReissueJobData, attempt: JobAttempt): Promise<void> {
    const ctx = await this.jobContext();
    const order = await this.loadOrder(ctx, data.orderCode);

    if (!order || order.state !== "ArrangingAdditionalPayment") {
      return;
    }

    const open = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode: order.code, kind: "dijbekero", withdrawnAt: IsNull() },
      order: { issuedAt: "DESC" },
    });

    const deficit = Math.max(0, order.totalWithTax - totalCoveredByPayments(order));
    const stale = open.filter(
      (dijbekero) => !dijbekeroSatisfied(order, dijbekero) && dijbekero.amount !== deficit
    );

    if (stale.length === 0) {
      return;
    }

    if (!(await this.wasModifiedInLastSession(ctx, order.id))) {
      return;
    }

    await this.runWithFinalAlert(
      ctx,
      order,
      "a pótdíjbekérő újrakiállítását",
      attempt,
      async () => {
        for (const dijbekero of stale) {
          const what = `a(z) ${dijbekero.documentNumber} díjbekérő törlését`;
          const response = await this.callAgent(ctx, order, what, attempt, () =>
            this.agent.deleteProForma({
              agentKey: this.agentKey(),
              documentNumber: dijbekero.documentNumber,
            })
          );

          if (response === undefined) {
            return;
          }

          if (!response.ok && response.errorCode !== PRO_FORMA_NOT_FOUND) {
            await this.reportRefusal(ctx, order, what, response, attempt);
            return;
          }

          await this.connection
            .getRepository(ctx, IssuedDocument)
            .update({ id: dijbekero.id }, { withdrawnAt: new Date() });

          await this.orderService.addNoteToOrder(ctx, {
            id: order.id,
            note: `A(z) ${dijbekero.documentNumber} pótdíjbekérőt a rendszer törölte a Számlázz.hu-ban, mert a rendelést ismét módosították; az új különbözetről új díjbekérő megy ki.`,
            isPublic: false,
          });
        }

        await this.enqueue({
          orderCode: order.code,
          kind: "dijbekero",
          fizmod: stale[0].fizmod,
          deadlineDays: BANK_TRANSFER_DEADLINE_DAYS,
          notifyTransfer: true,
        });
      }
    );
  }

  private async wasModifiedInLastSession(ctx: RequestContext, orderId: ID): Promise<boolean> {
    const entries = await this.connection.getRepository(ctx, OrderHistoryEntry).find({
      where: {
        order: { id: orderId },
        type: In([HistoryEntryType.ORDER_STATE_TRANSITION, HistoryEntryType.ORDER_MODIFIED]),
      },
      order: { createdAt: "DESC", id: "DESC" },
    });

    return modifiedInLastModifyingSession(entries);
  }

  /**
   * Deletes the order's open díjbekérő in Számlázz.hu once the order no
   * longer owes it, so the buyer's Számlázz.hu account stops listing it as
   * due; the owner gets a private order note. A díjbekérő Számlázz.hu no
   * longer has (error 335) counts as deleted.
   */
  private async withdrawDijbekero(data: WithdrawJobData, attempt: JobAttempt): Promise<void> {
    const ctx = await this.jobContext();
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: data.orderCode },
      relations: { payments: true },
    });

    if (!order || !withdrawsDijbekero(data.toState, order.payments)) {
      return;
    }

    await this.runWithFinalAlert(ctx, order, "a díjbekérő törlését", attempt, async () => {
      const open = await this.connection.getRepository(ctx, IssuedDocument).find({
        where: { orderCode: order.code, kind: "dijbekero", withdrawnAt: IsNull() },
      });

      for (const dijbekero of open) {
        const what = `a(z) ${dijbekero.documentNumber} díjbekérő törlését`;
        const response = await this.callAgent(ctx, order, what, attempt, () =>
          this.agent.deleteProForma({
            agentKey: this.agentKey(),
            documentNumber: dijbekero.documentNumber,
          })
        );

        if (response === undefined) {
          continue;
        }

        if (!response.ok && response.errorCode !== PRO_FORMA_NOT_FOUND) {
          await this.reportRefusal(ctx, order, what, response, attempt);
          continue;
        }

        await this.connection
          .getRepository(ctx, IssuedDocument)
          .update({ id: dijbekero.id }, { withdrawnAt: new Date() });

        await this.orderService.addNoteToOrder(ctx, {
          id: order.id,
          note: `A(z) ${dijbekero.documentNumber} díjbekérőt a rendszer törölte a Számlázz.hu-ban, mert ${withdrawalReason(data.toState)}.`,
          isPublic: false,
        });
      }
    });
  }

  private async flagOrder(ctx: RequestContext, order: Order, detail: string): Promise<void> {
    Logger.error(`A(z) ${order.code} rendelés: ${detail}`, LOG_CONTEXT);

    await this.orderService.addNoteToOrder(ctx, { id: order.id, note: detail, isPublic: false });
    await this.eventBus.publish(new SzamlazzFlagEvent(ctx, String(order.id), order.code, detail));
  }

  private async callAgent<T>(
    ctx: RequestContext,
    order: Order,
    what: string,
    attempt: JobAttempt,
    fn: () => Promise<T>
  ): Promise<T | undefined> {
    try {
      return await fn();
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);

      if (!attempt.last) {
        throw new SzamlazzTransportError(
          `A Számlázz.hu hálózati hiba miatt nem válaszolt (${what}): ${reason}.`
        );
      }

      await this.flagOrder(
        ctx,
        order,
        `A Számlázz.hu többszöri próbálkozás után sem válaszolt (${what}): ${reason}. A művelet nem történt meg.`
      );

      return undefined;
    }
  }

  private async runWithFinalAlert(
    ctx: RequestContext,
    order: Order,
    what: string,
    attempt: JobAttempt,
    fn: () => Promise<void>
  ): Promise<void> {
    try {
      await fn();
    } catch (error: unknown) {
      if (
        !attempt.last ||
        error instanceof SzamlazzBusy ||
        error instanceof SzamlazzTransportError
      ) {
        throw error;
      }

      const reason = error instanceof Error ? error.message : String(error);

      await this.flagOrder(
        ctx,
        order,
        `A Számlázz.hu művelet többszöri próbálkozás után sem sikerült (${what}): ${reason}. A művelet nem történt meg.`
      );
    }
  }

  /**
   * A refusal asking to try again later gives the job back to the queue
   * (spaced out, see `invoicingRetryDelay`) until its last attempt; any other
   * refusal, or the last attempt's, is final: the owner gets a private order
   * note and the Számlázz.hu alert email with the Agent's reason.
   */
  private async reportRefusal(
    ctx: RequestContext,
    order: Order,
    what: string,
    failure: AgentDocumentFailure,
    attempt: JobAttempt
  ): Promise<void> {
    const code = failure.errorCode === undefined ? "" : ` (hibakód ${String(failure.errorCode)})`;

    if (asksToRetryLater(failure) && !attempt.last) {
      throw new SzamlazzBusy(
        `A Számlázz.hu kérésére később újrapróbáljuk ${what}: ${failure.message}${code}.`
      );
    }

    const retried = asksToRetryLater(failure) ? " Többszöri próbálkozás után sem sikerült." : "";
    const detail = `A Számlázz.hu elutasította ${what}: ${failure.message}${code}.${retried} A művelet nem történt meg.`;

    await this.flagOrder(ctx, order, detail);
  }

  private async enqueueWithdraw(data: WithdrawJobData): Promise<void> {
    if (!this.withdrawQueue) {
      throw new Error("A díjbekérő-törlési sor még nem áll rendelkezésre.");
    }

    await this.withdrawQueue.add(data, { retries: MAX_ATTEMPTS - 1 });
  }

  private async issueDocument(data: IssueJobData, attempt: JobAttempt): Promise<void> {
    const ctx = await this.jobContext();
    const order = await this.loadOrder(ctx, data.orderCode);

    if (!order) {
      Logger.error(
        `A(z) ${data.orderCode} rendelés nem található — dokumentum nem kiállítható.`,
        LOG_CONTEXT
      );
      return;
    }

    if (isInvoiceSkipped(triggeringPayment(order, data.kind))) {
      const label = DOCUMENT_NAMES[data.kind];

      Logger.info(
        `A(z) ${order.code} rendelés ${label} kiállítása kihagyva (skipInvoice).`,
        LOG_CONTEXT
      );

      await this.orderService.addNoteToOrder(ctx, {
        id: order.id,
        note: `A(z) ${label} kiállítása kihagyva (kézi fizetés).`,
        isPublic: false,
      });

      return;
    }

    await this.runWithFinalAlert(
      ctx,
      order,
      `a(z) ${DOCUMENT_NAMES[data.kind]} kiállítását`,
      attempt,
      async () => {
        const resolved = await this.resolveKind(ctx, order, data.kind);
        const documentNumber = await this.issuedNumber(ctx, order, resolved.kind);

        if (documentNumber !== null) {
          if (resolved.kind === "szamla" || resolved.kind === "vegszamla") {
            await this.maybeIssueIncreaseCorrection(ctx, order, attempt);
          }

          return;
        }

        const request = await this.buildRequest(ctx, order, resolved, data);

        if (request === null) {
          return;
        }

        const what = `a(z) ${DOCUMENT_NAMES[request.kind]} kiállítását`;
        const response = await this.callAgent(ctx, order, what, attempt, () =>
          this.agent.createDocument({
            action: "invoice",
            xml: buildInvoiceXml(request),
          })
        );

        if (response === undefined) {
          return;
        }

        if (!response.ok) {
          if (isDuplicateOrderNumber(response)) {
            await this.recoverDuplicateDocument(
              ctx,
              order,
              request,
              response,
              attempt,
              data.notifyTransfer === true
            );
            return;
          }

          await this.reportRefusal(ctx, order, what, response, attempt);
          return;
        }

        await this.saveDocument(ctx, order, request, response.documentNumber);

        Logger.info(
          `A(z) ${order.code} rendelés ${request.kind} dokumentuma kiállítva: ${response.documentNumber}.`,
          LOG_CONTEXT
        );

        if (data.notifyTransfer) {
          await this.publishTransferDetails(ctx, order);
        }
      }
    );
  }

  private async publishTransferDetails(ctx: RequestContext, order: Order): Promise<void> {
    if ((await loadTransferInstructions(this.connection, ctx, order, new Date())) === null) {
      return;
    }

    const orderCtx = await this.requestContextService.create({
      apiType: "admin",
      channelOrToken: ctx.channel,
      languageCode: VENDURE_LANGUAGE_CODES[orderLanguage(order)],
    });

    await this.eventBus.publish(new OrderSwitchedToTransferEvent(orderCtx, order.id));
  }

  private async recoverDuplicateDocument(
    ctx: RequestContext,
    order: Order,
    request: InvoiceRequest,
    failure: AgentDocumentFailure,
    attempt: JobAttempt,
    notifyTransfer: boolean
  ): Promise<void> {
    const fresh = await this.callAgent(
      ctx,
      order,
      `a(z) ${DOCUMENT_NAMES[request.kind]} lekérdezését`,
      attempt,
      () =>
        this.agent.queryDocument({
          agentKey: this.agentKey(),
          currencyCode: order.currencyCode,
          orderNumber: order.code,
        })
    );

    if (fresh === undefined) {
      return;
    }

    if (
      fresh.ok &&
      fresh.state.tipus === TIPUS_BY_KIND[request.kind] &&
      fresh.state.gross === documentTotalOf(request)
    ) {
      await this.saveDocument(ctx, order, request, fresh.state.documentNumber);

      Logger.info(
        `A(z) ${order.code} rendelés meglévő ${request.kind} dokumentuma rögzítve: ${fresh.state.documentNumber}.`,
        LOG_CONTEXT
      );

      if (notifyTransfer) {
        await this.publishTransferDetails(ctx, order);
      }

      return;
    }

    await this.reportRefusal(
      ctx,
      order,
      `a(z) ${DOCUMENT_NAMES[request.kind]} kiállítását`,
      failure,
      attempt
    );
  }

  /**
   * The refund's document follow-up (ADR 0021 §7): the settled refund
   * corrects the settlement document its payment rode in on — full → stornó
   * (xmlszamlast), partial → helyesbítő számla. Idempotent per refund (the
   * IssuedDocument row stamped with the refund's id); a missing document
   * gives the job back for the retry budget.
   */
  private async issueRefundDocument(data: RefundJobData, attempt: JobAttempt): Promise<void> {
    const ctx = await this.jobContext();
    const refund = await this.connection.getRepository(ctx, Refund).findOne({
      where: { id: data.refundId },
      relations: { payment: true },
    });

    if (refund === null) {
      Logger.error(
        `A(z) ${data.refundId} azonosítójú visszatérítés nem található — dokumentum nem kiállítható.`,
        LOG_CONTEXT
      );
      return;
    }

    const order = await this.loadOrder(ctx, data.orderCode);

    if (!order) {
      Logger.error(
        `A(z) ${data.orderCode} rendelés nem található — a visszatérítés dokumentuma nem kiállítható.`,
        LOG_CONTEXT
      );
      return;
    }

    await this.runWithFinalAlert(
      ctx,
      order,
      "a visszatérítés dokumentumának kiállítását",
      attempt,
      async () => {
        const existing = await this.connection.getRepository(ctx, IssuedDocument).findOne({
          where: { refundId: Number(refund.id) },
        });

        if (existing !== null) {
          return;
        }

        const target = await this.settlementDocument(ctx, order.code, refund);

        if (target === null) {
          throw new DocumentNotReady(
            `A(z) ${order.code} rendelés ${refund.payment.method} fizetésének dokumentuma még nem jelent meg — a korrekció nincs amire épülne.`
          );
        }

        const kind = refundDocumentKind(refund.total, documentAmountOf(target));

        if (kind === "storno") {
          await this.issueStorno(ctx, order, target, refund, attempt);
          return;
        }

        await this.issueCorrection(ctx, order, target, refund, attempt);
      }
    );
  }

  /** The document the refunded money rode in on: the végszámla once issued,
   * otherwise the deposit's előlegszámla or the settlement's own számla/végszámla. */
  private async settlementDocument(
    ctx: RequestContext,
    orderCode: string,
    refund: Refund
  ): Promise<IssuedDocument | null> {
    const repo = this.connection.getRepository(ctx, IssuedDocument);
    const vegszamla = await repo.findOne({
      where: { orderCode, kind: "vegszamla" },
      order: { issuedAt: "DESC" },
    });

    if (vegszamla !== null) {
      return vegszamla;
    }

    if (refund.payment.metadata["role"] === "deposit") {
      return repo.findOne({
        where: { orderCode, kind: "elolegszamla" },
        order: { issuedAt: "DESC" },
      });
    }

    const eloleg = await repo.findOne({
      where: { orderCode, kind: "elolegszamla" },
    });

    return repo.findOne({
      where: { orderCode, kind: settledDocumentKind(eloleg !== null) },
      order: { issuedAt: "DESC" },
    });
  }

  private async issueStorno(
    ctx: RequestContext,
    order: Order,
    target: IssuedDocument,
    refund: Refund,
    attempt: JobAttempt
  ): Promise<void> {
    const what = `a(z) ${target.documentNumber} dokumentum stornóját`;
    const response = await this.callAgent(ctx, order, what, attempt, () =>
      this.agent.createDocument({
        action: "storno",
        xml: buildStornoXml({
          agentKey: this.agentKey(),
          documentNumber: target.documentNumber,
          voidedAt: new Date(),
        }),
      })
    );

    if (response === undefined) {
      return;
    }

    if (!response.ok) {
      await this.reportRefusal(ctx, order, what, response, attempt);
      return;
    }

    await this.connection.getRepository(ctx, IssuedDocument).save(
      new IssuedDocument({
        orderCode: order.code,
        kind: "storno",
        documentNumber: response.documentNumber,
        fizmod: target.fizmod,
        amount: -documentAmountOf(target),
        issuedAt: new Date(),
        refundId: Number(refund.id),
      })
    );

    Logger.info(
      `A(z) ${order.code} rendelés ${target.documentNumber} dokumentuma stornózva: ${response.documentNumber}.`,
      LOG_CONTEXT
    );
  }

  private async flagUnknownFizmod(
    ctx: RequestContext,
    order: Order,
    kind: InvoiceKind,
    methodCode: string
  ): Promise<void> {
    const label = DOCUMENT_NAMES[kind];

    await this.flagOrder(
      ctx,
      order,
      `A(z) ${order.code} rendelés ${label} dokumentumának fizetési módja nem ismert (${methodCode}) — a(z) ${label} nem készült el, manuális intézkedés szükséges.`
    );
  }

  private async issueCorrection(
    ctx: RequestContext,
    order: Order,
    target: IssuedDocument,
    refund: Refund,
    attempt: JobAttempt
  ): Promise<void> {
    const { mode, standardRate } = await this.orderVat(ctx, order);
    const genericVat = invoiceVat(mode, standardRate);
    const brandName = brandNameForOrder(order.customFields.originDomain);
    const language = orderLanguage(order);
    const lines =
      target.kind === "elolegszamla"
        ? refundCorrectionLines({
            orderCode: order.code,
            brandName,
            language,
            genericVat,
            shippingVat: genericVat,
            total: refund.total,
            shipping: 0,
            items: [],
            modification: undefined,
            genericOnly: true,
          })
        : await this.itemizedRefundCorrectionLines(ctx, order, refund, mode, standardRate);

    await this.issueHelyesbitoDocument(
      ctx,
      order,
      target,
      refund.method,
      lines,
      -refund.total,
      { refundId: Number(refund.id) },
      attempt
    );
  }

  private async itemizedRefundCorrectionLines(
    ctx: RequestContext,
    order: Order,
    refund: Refund,
    mode: VatMode,
    standardRate: number
  ): Promise<InvoiceLine[]> {
    const refundLines = await this.connection.getRepository(ctx, RefundLine).find({
      where: { refund: { id: refund.id } },
      relations: { orderLine: { productVariant: true } },
    });
    const modification = await this.connection.getRepository(ctx, OrderModification).findOne({
      where: { refund: { id: refund.id } },
      relations: {
        lines: { orderLine: { productVariant: true } },
        surcharges: true,
      },
    });

    return refundCorrectionLines({
      orderCode: order.code,
      brandName: brandNameForOrder(order.customFields.originDomain),
      language: orderLanguage(order),
      genericVat: invoiceVat(mode, standardRate),
      shippingVat: this.shippingVatOf(order, mode, standardRate),
      total: refund.total,
      shipping: refundShipping(refund),
      items: this.refundItemSlices(ctx, order, refundLines, modification, mode, standardRate),
      modification: modificationSummary(modification),
      genericOnly: false,
    });
  }

  private refundItemSlices(
    ctx: RequestContext,
    order: Order,
    refundLines: readonly RefundLine[],
    modification: OrderModification | null,
    mode: VatMode,
    standardRate: number
  ): OrderLineSlice[] {
    const languages = this.documentLanguages(ctx, order);
    const positiveLines = refundLines.filter((line) => line.quantity > 0);

    if (positiveLines.length > 0) {
      return positiveLines.map((line) => ({
        name: translateEntity(line.orderLine.productVariant, languages).name,
        quantity: line.quantity,
        gross: line.orderLine.proratedUnitPriceWithTax * line.quantity,
        vat: orderLineVat(line.orderLine.taxLines, mode, standardRate),
      }));
    }

    if (modification === null) {
      return [];
    }

    return modification.lines
      .filter((line) => line.quantity < 0)
      .map((line) => {
        const quantity = Math.abs(line.quantity);

        return {
          name: translateEntity(line.orderLine.productVariant, languages).name,
          quantity,
          gross: line.orderLine.proratedUnitPriceWithTax * quantity,
          vat: orderLineVat(line.orderLine.taxLines, mode, standardRate),
        };
      });
  }

  /**
   * The paid increase's correction (the order-lifecycle spec): when the
   * increase's payment settles against a settlement document that already
   * exists, one positive helyesbítő references it — idempotent per settled
   * payment, the correction's amount the money the issued documents do not
   * cover yet. A stornózott document is never corrected; the owner handles
   * the documents by hand.
   */
  private async maybeIssueIncreaseCorrection(
    ctx: RequestContext,
    order: Order,
    attempt: JobAttempt
  ): Promise<void> {
    const rows = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode: order.code },
    });

    if (rows.some((row) => row.kind === "storno")) {
      await this.flagOrder(
        ctx,
        order,
        `A(z) ${order.code} rendeléshez stornó dokumentum is tartozik, és új fizetés rögzült — a pótfizetés dokumentumát kézzel kell kiállítani (a stornózott dokumentumra helyesbítő nem építhető).`
      );
      return;
    }

    const settlement = rows
      .filter((row) => row.kind === "szamla" || row.kind === "vegszamla")
      .toSorted((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime())
      .at(0);

    if (settlement === undefined) {
      return;
    }

    const completing = settledPayment(order);

    if (completing === undefined) {
      return;
    }

    const existing = await this.connection.getRepository(ctx, IssuedDocument).findOne({
      where: { paymentId: Number(completing.id) },
    });

    if (existing !== null) {
      return;
    }

    const documented = rows
      .filter((row) => SETTLEMENT_KINDS.has(row.kind))
      .reduce((sum, row) => sum + documentAmountOf(row), 0);
    const uncovered = totalCoveredByPayments(order) - documented;

    if (uncovered <= 0) {
      return;
    }

    const { mode, standardRate: ratePercent } = await this.orderVat(ctx, order);

    await this.issueHelyesbitoDocument(
      ctx,
      order,
      settlement,
      completing.method,
      [
        increaseCorrectionLine(
          order.code,
          uncovered,
          invoiceVat(mode, ratePercent),
          brandNameForOrder(order.customFields.originDomain),
          orderLanguage(order)
        ),
      ],
      uncovered,
      { paymentId: Number(completing.id) },
      attempt
    );
  }

  private async issueHelyesbitoDocument(
    ctx: RequestContext,
    order: Order,
    target: IssuedDocument,
    method: string,
    lines: InvoiceLine[],
    amount: number,
    row: { refundId?: number; paymentId?: number },
    attempt: JobAttempt
  ): Promise<void> {
    const fizmod = fizmodForMethod(method);

    if (fizmod === undefined) {
      await this.flagUnknownFizmod(ctx, order, "helyesbito", method);
      return;
    }

    const now = new Date();
    const request: InvoiceRequest = {
      kind: "helyesbito",
      currencyCode: order.currencyCode,
      orderCode: order.code,
      prefix: this.config.prefix,
      fizmod,
      paid: true,
      deadline: isoDate(now),
      buyer: this.buyerOf(order),
      language: orderLanguage(order),
      lines,
      helyesbitettSzamlaszam: target.documentNumber,
      agentKey: this.agentKey(),
    };

    const what = `a(z) ${DOCUMENT_NAMES.helyesbito} kiállítását`;
    const response = await this.callAgent(ctx, order, what, attempt, () =>
      this.agent.createDocument({
        action: "invoice",
        xml: buildInvoiceXml(request),
      })
    );

    if (response === undefined) {
      return;
    }

    if (!response.ok) {
      await this.reportRefusal(ctx, order, what, response, attempt);
      return;
    }

    await this.connection.getRepository(ctx, IssuedDocument).save(
      new IssuedDocument({
        orderCode: order.code,
        kind: "helyesbito",
        documentNumber: response.documentNumber,
        fizmod,
        amount,
        issuedAt: now,
        refundId: row.refundId ?? null,
        paymentId: row.paymentId ?? null,
      })
    );

    Logger.info(
      `A(z) ${order.code} rendelés ${target.documentNumber} dokumentumának helyesbítő számlája kiállítva: ${response.documentNumber}.`,
      LOG_CONTEXT
    );
  }

  /**
   * The "szamla" enqueue is the settlement branch and decides between számla
   * and végszámla: the deposit branch closes with a végszámla. Its
   * előlegszámla must already be a row — otherwise the pairing would be lost
   * silently, so the job gives back and retries within the attempt budget.
   */
  private async resolveKind(
    ctx: RequestContext,
    order: Order,
    kind: InvoiceKind
  ): Promise<ResolvedDocument> {
    if (kind !== "szamla") {
      return { kind };
    }

    const eloleg = await this.connection.getRepository(ctx, IssuedDocument).findOne({
      where: { orderCode: order.code, kind: "elolegszamla" },
    });

    if (eloleg === null && paymentArrangement(order).kind === "deposit") {
      throw new DocumentNotReady(
        `A(z) ${order.code} rendelés előlegszámlája még nem jelent meg — a végszámla nem párítható.`
      );
    }

    return {
      kind: settledDocumentKind(eloleg !== null),
      elolegszamlaNumber: eloleg?.documentNumber,
    };
  }

  private async buildRequest(
    ctx: RequestContext,
    order: Order,
    resolved: ResolvedDocument,
    data: IssueJobData
  ): Promise<InvoiceRequest | null> {
    const now = new Date();
    const buyer = this.buyerOf(order);
    const { mode, standardRate } = await this.orderVat(ctx, order);

    const base = {
      currencyCode: order.currencyCode,
      orderCode: order.code,
      prefix: this.config.prefix,
      buyer,
      language: orderLanguage(order),
      agentKey: this.agentKey(),
    };

    if (resolved.kind === "elolegszamla") {
      const deposit = settledDepositPayment(order);

      if (deposit === undefined) {
        throw new DocumentNotReady(
          `A(z) ${order.code} rendelés előlegfizetése még nem látható — az előlegszámla nincs amire épülne.`
        );
      }

      const fizmod = fizmodForMethod(deposit.method);

      if (fizmod === undefined) {
        await this.flagUnknownFizmod(ctx, order, "elolegszamla", deposit.method);
        return null;
      }

      return {
        ...base,
        kind: "elolegszamla",
        fizmod,
        paid: true,
        deadline: isoDate(now),
        lines: [
          depositLine(
            order.code,
            deposit.amount,
            invoiceVat(mode, standardRate),
            brandNameForOrder(order.customFields.originDomain),
            base.language
          ),
        ],
      };
    }

    if (resolved.kind === "dijbekero") {
      if (data.fizmod === undefined || data.deadlineDays === undefined) {
        Logger.error(
          `A(z) ${order.code} rendelés díjbekérője hiányos soradattal érkezett — dokumentum nem kiállítható.`,
          LOG_CONTEXT
        );
        return null;
      }

      if (order.state !== "ArrangingPayment" && order.state !== "ArrangingAdditionalPayment") {
        // The demand was satisfied on another path while the job waited.
        Logger.info(
          `A(z) ${order.code} rendelés már nem vár fizetésre (${order.state}) — díjbekérő nem kellett.`,
          LOG_CONTEXT
        );
        return null;
      }

      if (order.state === "ArrangingAdditionalPayment") {
        const deficit = order.totalWithTax - totalCoveredByPayments(order);

        if (deficit <= 0) {
          // The demand was satisfied on another path while the job waited.
          Logger.info(
            `A(z) ${order.code} rendelés különbözete közben kiegyenlült — pótdíjbekérő nem kellett.`,
            LOG_CONTEXT
          );
          return null;
        }

        // The transfer pipeline settles HUF orders only (bank-transfer-handler):
        // the option can only be chosen where it is eligible, and the gate
        // keeps a leaked choice from minting a demand the pipeline cannot settle.
        if (!(await bankTransferAllowed(this.connection, ctx, order))) {
          Logger.info(
            `A(z) ${order.code} rendelés számára nem érhető el átutalás — pótdíjbekérő nem készül.`,
            LOG_CONTEXT
          );
          return null;
        }

        return {
          ...base,
          kind: "dijbekero",
          fizmod: data.fizmod,
          paid: false,
          deadline: deadlineIn(data.deadlineDays, now),
          lines: [
            deficitLine(
              order.code,
              deficit,
              invoiceVat(mode, standardRate),
              brandNameForOrder(order.customFields.originDomain),
              base.language
            ),
          ],
        };
      }

      const arrangement = paymentArrangement(order);

      return {
        ...base,
        kind: "dijbekero",
        fizmod: data.fizmod,
        paid: false,
        deadline: deadlineIn(data.deadlineDays, now),
        lines:
          arrangement.kind === "deposit"
            ? [
                depositLine(
                  order.code,
                  arrangement.deposit,
                  invoiceVat(mode, standardRate),
                  brandNameForOrder(order.customFields.originDomain),
                  base.language
                ),
              ]
            : orderInvoiceLines(
                this.lineSlices(ctx, order, mode, standardRate),
                base.language,
                this.shippingSlice(order, mode, standardRate)
              ),
      };
    }

    if (resolved.kind === "vegszamla") {
      return {
        ...base,
        kind: "vegszamla",
        fizmod: COD_FIZMOD,
        paid: true,
        deadline: isoDate(now),
        lines: orderInvoiceLines(
          this.lineSlices(ctx, order, mode, standardRate),
          base.language,
          this.shippingSlice(order, mode, standardRate)
        ),
        elolegszamlaNumber: resolved.elolegszamlaNumber,
      };
    }

    const settling = settledPayment(order);

    if (settling === undefined) {
      throw new DocumentNotReady(
        `A(z) ${order.code} rendelés kiegyenlítő fizetése még nem látható — a számla nincs amire épülne.`
      );
    }

    const fizmod = fizmodForMethod(settling.method);

    if (fizmod === undefined) {
      await this.flagUnknownFizmod(ctx, order, "szamla", settling.method);
      return null;
    }

    return {
      ...base,
      kind: "szamla",
      fizmod,
      paid: true,
      deadline: isoDate(now),
      lines: orderInvoiceLines(
        this.lineSlices(ctx, order, mode, standardRate),
        base.language,
        this.shippingSlice(order, mode, standardRate)
      ),
    };
  }

  /** The order's buyer slice: the billing or delivery address, falling back to the customer's name. */
  private buyerOf(order: Order): InvoiceBuyer {
    const address = buyerAddress(order);

    return invoiceBuyer({
      company: address.company ?? null,
      fullName: address.fullName ?? null,
      streetLine1: address.streetLine1 ?? null,
      streetLine2: address.streetLine2 ?? null,
      postalCode: address.postalCode ?? null,
      city: address.city ?? null,
      countryCode: address.countryCode ?? null,
      customerFirstName: order.customer?.firstName ?? null,
      customerLastName: order.customer?.lastName ?? null,
      customerEmailAddress: order.customer?.emailAddress ?? null,
    });
  }

  /** The VAT treatment of the order's storefront channel, whatever channel the job runs in. */
  private async orderVat(
    ctx: RequestContext,
    order: Order
  ): Promise<{ mode: VatMode; standardRate: number }> {
    const channel = await loadOrderStorefrontChannel(this.connection, ctx, order.id);
    const mode = orderVatMode(order, channel);

    if (mode === "aam") {
      return { mode, standardRate: 0 };
    }

    return {
      mode,
      standardRate: await standardVatRateForChannelDefaultZone(ctx.copy(channel), this.connection),
    };
  }

  /**
   * The order's lines in the document's own units: the gross line totals after
   * every promotion (the set discounts are item-level promotions, absent from
   * the undiscounted `linePriceWithTax`) under the order's VAT treatment
   * (AAM, or the TaxLine percents).
   */
  private lineSlices(
    ctx: RequestContext,
    order: Order,
    mode: VatMode,
    standardRate: number
  ): OrderLineSlice[] {
    const languages = this.documentLanguages(ctx, order);

    return order.lines.map((line) => ({
      name: translateEntity(line.productVariant, languages).name,
      quantity: line.quantity,
      gross: line.proratedLinePriceWithTax,
      vat: orderLineVat(line.taxLines, mode, standardRate),
    }));
  }

  private documentLanguages(ctx: RequestContext, order: Order): [LanguageCode, LanguageCode] {
    return [VENDURE_LANGUAGE_CODES[orderLanguage(order)], ctx.channel.defaultLanguageCode];
  }

  private shippingVatOf(order: Order, mode: VatMode, standardRate: number): InvoiceVat {
    return invoiceVat(mode, vatPercentOf(order.shippingLines[0]?.taxLines) ?? standardRate);
  }

  private shippingSlice(
    order: Order,
    mode: VatMode,
    standardRate: number
  ): { gross: number; vat: InvoiceVat } | undefined {
    if (order.shippingWithTax <= 0) {
      return undefined;
    }

    return {
      gross: order.shippingWithTax,
      vat: this.shippingVatOf(order, mode, standardRate),
    };
  }

  private async saveDocument(
    ctx: RequestContext,
    order: Order,
    request: InvoiceRequest,
    documentNumber: string
  ): Promise<void> {
    await this.connection.getRepository(ctx, IssuedDocument).save(
      new IssuedDocument({
        orderCode: order.code,
        kind: request.kind,
        documentNumber,
        fizmod: request.fizmod,
        amount: request.lines.reduce((sum, line) => sum + line.gross, 0),
        issuedAt: new Date(),
      })
    );
  }

  private async issuedNumber(
    ctx: RequestContext,
    order: Order,
    kind: InvoiceKind
  ): Promise<string | null> {
    if (kind !== "dijbekero") {
      const existing = await this.connection.getRepository(ctx, IssuedDocument).findOne({
        where: { orderCode: order.code, kind },
      });

      return existing?.documentNumber ?? null;
    }

    const open = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode: order.code, kind, withdrawnAt: IsNull() },
      order: { issuedAt: "DESC" },
    });

    const outstanding = open.find((dijbekero) => !dijbekeroSatisfied(order, dijbekero));

    return outstanding?.documentNumber ?? null;
  }

  private async loadOrder(ctx: RequestContext, orderCode: string): Promise<Order | null> {
    return this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: {
        lines: { productVariant: true },
        customer: true,
        payments: { refunds: true },
        shippingLines: { shippingMethod: true },
        // The transfer-capability gate reads the order's own channels (the
        // storefront that may offer bank transfer), not the job's channel.
        channels: true,
      },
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

function settledDepositPayment(order: Order): Payment | undefined {
  return order.payments.findLast(
    (payment) => payment.state === "Settled" && payment.metadata["role"] === "deposit"
  );
}

function settledPayment(order: Order): Payment | undefined {
  return order.payments
    .filter((payment) => payment.state === "Settled")
    .toSorted((a, b) => Number(b.id) - Number(a.id))
    .at(0);
}

/**
 * Whether the díjbekérő's demand is already satisfied: covering payments
 * recorded from it reach its own amount. A satisfied díjbekérő stays (the
 * owner's pairing record) and stops blocking a fresh demand; an unsatisfied
 * one still stands.
 */
function dijbekeroSatisfied(order: Order, dijbekero: IssuedDocument): boolean {
  return (
    paymentsRecordedFrom(order.payments, dijbekero.documentNumber) >= documentAmountOf(dijbekero)
  );
}

/** The document total the request asks the Agent to issue (the lines' gross sum). */
function documentTotalOf(request: InvoiceRequest): number {
  return request.lines.reduce((sum, line) => sum + line.gross, 0);
}

function triggeringPayment(order: Order, kind: InvoiceKind): Payment | undefined {
  if (kind === "elolegszamla") {
    return settledDepositPayment(order);
  }

  if (kind === "szamla") {
    return settledPayment(order);
  }

  return undefined;
}

function orderLineVat(
  taxLines: readonly { taxRate: number }[],
  mode: VatMode,
  standardRate: number
): InvoiceVat {
  return invoiceVat(mode, vatPercentOf(taxLines) ?? standardRate);
}

function modificationSummary(
  modification: OrderModification | null
): RefundCorrectionModification | undefined {
  if (modification === null) {
    return undefined;
  }

  return {
    priceChange: modification.priceChange,
    reductionsOnly:
      modification.surcharges.length === 0 && !modification.lines.some((line) => line.quantity > 0),
  };
}

function refundShipping(refund: Refund): number {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Vendure still stores Refund.shipping from the deprecated RefundOrderInput.shipping field, the only source for the shipping correction line.
  return refund.shipping;
}
