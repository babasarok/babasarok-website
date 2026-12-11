import { Inject, Injectable, type InjectionToken } from "@nestjs/common";
import {
  EventBus,
  Fulfillment,
  FulfillmentService,
  GlobalSettingsService,
  isGraphQlErrorResult,
  Logger,
  Order,
  OrderService,
  RequestContextService,
  TransactionalConnection,
  type OrderState,
  type RequestContext,
} from "@vendure/core";
import { In, IsNull } from "typeorm";
import type { OrderLineInput } from "@vendure/common/lib/generated-types";
import {
  GlsError,
  type GlsClient,
  type GlsParcelStatus,
  type GlsParcelStatuses,
} from "./gls-client";
import type { GlsConfig } from "./gls-config";
import {
  glsLabelRequest,
  GLS_HANDLER_CODE,
  outstandingTotal,
  type LabelOrder,
} from "./gls-label-request";
import { GlsParcel } from "./gls-parcel.entity";
import { GlsParcelArrivedEvent } from "./gls-arrived-event";
import { GlsParcelProblemEvent } from "./gls-parcel-problem-event";
import { GlsPollFailureEvent } from "./gls-poll-failure-event";
import {
  glsStatusDecision,
  isReturnedStatus,
  unexpectedStatuses,
  wasHandedOver,
} from "./gls-status-decision";
import { glsSenderAddress } from "./gls-sender";
import { orderLanguage } from "../../shared/messages";
import { VENDURE_LANGUAGE_CODES } from "../../language-codes";

export const GLS_CLIENT: InjectionToken<GlsClient> = Symbol("GLS_CLIENT");

export const GLS_MODE: InjectionToken<GlsConfig["mode"]> = Symbol("GLS_MODE");

const LOG_CONTEXT = "GlsService";

/** The utánvét remainder's payment method (ADR 0021 §4): the cash GLS collected at handover. */
const COD_REMAINDER_METHOD = "cod-remainder";

/** Where a delivered utánvét order can stand: the deposit recorded, shipped or not yet seen shipped. */
const REMAINDER_ENTRY_STATES: ReadonlySet<string> = new Set(["DepositPaid", "Shipped"]);

const PARCEL_GONE_CODE = 4;

type GlsStatusBatch = Awaited<ReturnType<GlsClient["getParcelStatuses"]>>;

/** "A parcel not yet handed over answers err 26" — the quiet state between creation and hand-over. */
const NOT_YET_HANDED_OVER_CODE = 26;

/** GetParcelListStatuses takes at most 100 parcel numbers per call. */
const STATUS_BATCH_SIZE = 100;

const CONSECUTIVE_POLL_FAILURE_THRESHOLD = 3;

export interface GlsLabelFile {
  fileName: string;
  base64: string;
}

@Injectable()
export class GlsService {
  private consecutivePollFailures = 0;
  private pollFailureAlerted = false;

  constructor(
    private readonly connection: TransactionalConnection,
    private readonly eventBus: EventBus,
    private readonly fulfillmentService: FulfillmentService,
    private readonly orderService: OrderService,
    private readonly globalSettingsService: GlobalSettingsService,
    private readonly requestContextService: RequestContextService,
    @Inject(GLS_CLIENT) private readonly client: GlsClient,
    @Inject(GLS_MODE) private readonly mode: GlsConfig["mode"]
  ) {}

  async createLabel(
    ctx: RequestContext,
    orders: readonly Order[],
    lines: readonly OrderLineInput[]
  ): Promise<{ method: string; trackingCode: string }> {
    if (orders.length !== 1) {
      throw new Error("Egy GLS-címke pontosan egy rendelés tételeit tartalmazhatja.");
    }

    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orders[0].id },
      relations: {
        lines: true,
        payments: { refunds: true },
        customer: true,
        fulfillments: true,
        shippingLines: { shippingMethod: true },
      },
    });

    if (!order) {
      throw new Error(`Nincs rendelés ezzel az azonosítóval: ${orders[0].id}`);
    }

    const settings = await this.globalSettingsService.getSettings(ctx);

    const sender = glsSenderAddress(settings.customFields.glsSender);

    if (!sender.ok) {
      throw new Error(sender.reason);
    }

    const decision = glsLabelRequest(
      labelOrder(order),
      lines.map((l) => ({ orderLineId: String(l.orderLineId), quantity: l.quantity })),
      sender.address
    );

    if (!decision.ok) {
      throw new Error(decision.reason);
    }

    const label = await this.client.createLabel(decision.request).catch((error: unknown) => {
      throw new Error(createFailureText(error, order.code), { cause: error });
    });

    try {
      await this.connection.getRepository(ctx, GlsParcel).save(
        new GlsParcel({
          orderId: order.id,
          parcelId: label.parcelId,
          parcelNumber: String(label.parcelNumber),
          mode: this.mode,
          labelPdf: Buffer.from(label.pdf),
          deletedInGlsAt: null,
        })
      );
    } catch (error) {
      await this.client.deleteLabel(label.parcelId).catch((deleteError: unknown) => {
        Logger.error(
          `GLS parcel ${label.parcelNumber} (order ${order.code}) was created but could not be stored or deleted: ${String(deleteError)}`,
          LOG_CONTEXT
        );
      });

      throw error;
    }

    return { method: "GLS", trackingCode: String(label.parcelNumber) };
  }

  /** Deletes the fulfillment's parcel in GLS; a returned text blocks the cancellation. */
  async deleteLabelFor(ctx: RequestContext, fulfillment: Fulfillment): Promise<string | undefined> {
    const parcel = await this.connection
      .getRepository(ctx, GlsParcel)
      .findOne({ where: { parcelNumber: fulfillment.trackingCode } });

    if (!parcel || parcel.deletedInGlsAt) {
      return undefined;
    }

    if (parcel.mode !== this.mode) {
      return `A(z) ${parcel.parcelNumber} GLS-csomag „${parcel.mode}” módban készült, ez a kiszolgáló „${this.mode}” módban fut — itt nem törölhető.`;
    }

    try {
      await this.client.deleteLabel(parcel.parcelId);
    } catch (error) {
      if (!isParcelGone(error)) {
        return `A GLS nem törölte a(z) ${parcel.parcelNumber} csomagot (${glsFailureText(error)}), ezért a teljesítés nem sztornózható. Ha a csomagot már átadtad a futárnak, a GLS-nél intézd.`;
      }
    }

    await this.connection
      .getRepository(ctx, GlsParcel)
      .update({ id: parcel.id }, { deletedInGlsAt: new Date(), labelPdf: null });

    return undefined;
  }

  /** Drops the stored label PDF; the GLS record itself stays (reprints go through MyGLS). */
  async dropLabelPdfFor(ctx: RequestContext, fulfillment: Fulfillment): Promise<void> {
    await this.connection
      .getRepository(ctx, GlsParcel)
      .update({ parcelNumber: fulfillment.trackingCode }, { labelPdf: null });
  }

  async labelFile(ctx: RequestContext, fulfillmentId: string): Promise<GlsLabelFile | undefined> {
    const fulfillment = await this.connection
      .getRepository(ctx, Fulfillment)
      .findOne({ where: { id: fulfillmentId, handlerCode: GLS_HANDLER_CODE } });

    if (!fulfillment) {
      return undefined;
    }

    const parcel = await this.connection
      .getRepository(ctx, GlsParcel)
      .createQueryBuilder("parcel")
      .addSelect("parcel.labelPdf")
      .where("parcel.parcelNumber = :parcelNumber", { parcelNumber: fulfillment.trackingCode })
      .getOne();

    if (!parcel?.labelPdf) {
      return undefined;
    }

    return {
      fileName: `gls-${parcel.parcelNumber}.pdf`,
      base64: parcel.labelPdf.toString("base64"),
    };
  }

  /** The scheduled poll: GLS's status history decides shipped/arrival/delivered/problem per open parcel. */
  async pollStatuses(ctx: RequestContext): Promise<void> {
    const parcels = await this.pollableParcels(ctx);

    if (parcels.length === 0) {
      return;
    }

    let firstBatchError: string | null = null;

    for (const batch of batches(parcels, STATUS_BATCH_SIZE)) {
      let result: GlsStatusBatch;

      try {
        result = await this.client.getParcelStatuses(batch.map((p) => Number(p.parcelNumber)));
      } catch (error: unknown) {
        const reason = errorText(error);
        Logger.error(`A GLS státusz-lekérdezés nem sikerült: ${reason}`, LOG_CONTEXT);

        if (firstBatchError === null) {
          firstBatchError = reason;
        }

        continue;
      }

      await this.applyStatusBatch(ctx, batch, result);
    }

    if (firstBatchError !== null) {
      await this.recordBatchPollFailure(ctx, firstBatchError);
      return;
    }

    this.consecutivePollFailures = 0;
    this.pollFailureAlerted = false;
  }

  private async recordBatchPollFailure(ctx: RequestContext, reason: string): Promise<void> {
    this.consecutivePollFailures += 1;

    if (
      this.consecutivePollFailures < CONSECUTIVE_POLL_FAILURE_THRESHOLD ||
      this.pollFailureAlerted
    ) {
      return;
    }

    this.pollFailureAlerted = true;

    const detail =
      `A GLS státusz-lekérdezés ${this.consecutivePollFailures} egymást követő alkalommal nem sikerült.\n` +
      `Utolsó hiba: ${reason}`;

    await this.eventBus.publish(new GlsPollFailureEvent(ctx, detail));
  }

  private async applyStatusBatch(
    ctx: RequestContext,
    batch: readonly GlsParcel[],
    result: GlsStatusBatch
  ): Promise<void> {
    const byParcelId = new Map(batch.map((p) => [p.parcelId, p]));

    for (const error of result.errors.filter((e) => e.code !== NOT_YET_HANDED_OVER_CODE)) {
      Logger.warn(
        `A GLS státusz-lekérdezés hibát adott: ${error.code}: ${error.description} (${error.parcelIds.join(", ")})`,
        LOG_CONTEXT
      );

      for (const parcelId of error.parcelIds) {
        const parcel = byParcelId.get(parcelId);

        if (!parcel) {
          continue;
        }

        const detail =
          `A GLS státusz-lekérdezés hibát adott a(z) ${parcel.parcelNumber} csomagra: ` +
          `${error.code}: ${error.description || "ismeretlen hiba"}.`;

        await this.notifyParcelPollFailure(ctx, parcel, `gls-error:${error.code}`, detail);
      }
    }

    const errored = new Set(result.errors.flatMap((e) => e.parcelIds));

    for (const parcel of batch) {
      if (errored.has(parcel.parcelId)) {
        continue;
      }

      const wire = result.parcels.find((p) => p.parcelNumber === Number(parcel.parcelNumber));

      if (wire) {
        await this.applyStatusAction(ctx, parcel, wire);
      }
    }
  }

  private async pollableParcels(ctx: RequestContext): Promise<GlsParcel[]> {
    const parcels = await this.connection
      .getRepository(ctx, GlsParcel)
      .find({ where: { mode: this.mode, deletedInGlsAt: IsNull() } });

    if (parcels.length === 0) {
      return parcels;
    }

    const fulfillments = await this.connection
      .getRepository(ctx, Fulfillment)
      .find({ where: { trackingCode: In(parcels.map((p) => p.parcelNumber)) } });
    const byCode = new Map(fulfillments.map((f) => [f.trackingCode, f]));

    return parcels.filter((parcel) => {
      const state = byCode.get(parcel.parcelNumber)?.state;

      if (state === undefined) {
        Logger.warn(
          `A(z) ${parcel.parcelNumber} GLS-csomaghoz nem található teljesítés — nem pollolható.`,
          LOG_CONTEXT
        );
        return false;
      }

      return state !== "Delivered" && state !== "Cancelled";
    });
  }

  private async applyStatusAction(
    ctx: RequestContext,
    parcel: GlsParcel,
    wire: GlsParcelStatuses
  ): Promise<void> {
    const fulfillment = await this.connection
      .getRepository(ctx, Fulfillment)
      .findOne({ where: { trackingCode: parcel.parcelNumber } });

    if (!fulfillment) {
      Logger.warn(
        `A(z) ${parcel.parcelNumber} GLS-csomaghoz nem található teljesítés.`,
        LOG_CONTEXT
      );
      return;
    }

    const action = glsStatusDecision(wire.statuses);

    if (action.kind === "none") {
      const unexpected = unexpectedStatuses(wire.statuses);

      if (unexpected.length > 0) {
        const codes = [...new Set(unexpected.map((s) => s.code))].toSorted();
        const summary = unexpected
          .map((s) => (s.description ? `${s.code} (${s.description})` : s.code))
          .join(", ");
        const detail =
          `A(z) ${parcel.parcelNumber} GLS-csomagra ismeretlen vagy feldolgozatlan státuszkód érkezett: ${summary}. ` +
          `A rendelés állapota nem frissült automatikusan — ellenőrizd a MyGLS-ben.`;

        Logger.warn(detail, LOG_CONTEXT);
        await this.notifyParcelPollFailure(
          ctx,
          parcel,
          `unexpected-status:${codes.join(",")}`,
          detail
        );
      }

      return;
    }

    if (action.kind === "shipped") {
      if (fulfillment.state === "Pending") {
        await this.transition(ctx, parcel, fulfillment, "Shipped");
      }

      return;
    }

    // A handed-over parcel reflects on the fulfillment even when a problem
    // or arrival status is also in the history — the buyer email depends on
    // the Shipped transition. A delivered parcel needs no "it's on its way".
    if (
      action.kind !== "delivered" &&
      fulfillment.state === "Pending" &&
      wasHandedOver(wire.statuses)
    ) {
      await this.transition(ctx, parcel, fulfillment, "Shipped");
    }

    if (action.kind === "arrival") {
      await this.notifyArrival(ctx, parcel, action.status);
      return;
    }

    if (action.kind === "delivered") {
      if (fulfillment.state === "Delivered") {
        return;
      }

      // GLS delivers a utánvét parcel only against the courier's collection,
      // so the delivery is the remainder's payment: it is recorded first,
      // then the order closes. Any other unpaid order holds.
      if (
        !(await this.paymentsCoverTotal(ctx, parcel)) &&
        !(await this.recordCollectedRemainder(ctx, parcel))
      ) {
        Logger.info(
          `A(z) ${parcel.parcelNumber} GLS-csomag kézbesítve, de a(z) ${parcel.orderId} rendelés kifizetetlen — Shipped-ben marad.`,
          LOG_CONTEXT
        );
        return;
      }

      await this.transition(ctx, parcel, fulfillment, "Delivered");
      await this.dropLabelPdfFor(ctx, fulfillment);

      return;
    }

    if (action.status.code === parcel.problemNotifiedCode) {
      return;
    }

    const order = await this.connection
      .getRepository(ctx, Order)
      .findOne({ where: { id: parcel.orderId } });

    if (!order) {
      Logger.warn(
        `A(z) ${parcel.parcelNumber} GLS-csomag rendelése (${parcel.orderId}) nem található.`,
        LOG_CONTEXT
      );
      return;
    }

    // A parcel returned to sender (23/40) is the automatic `Returned` flag —
    // the state entry is the flag; the owner's exits (cancel or re-fulfill)
    // are manual, no auto-cancel (ADR 0021 §4).
    if (isReturnedStatus(action.status.code) && order.state === "Shipped") {
      const transition = await this.orderService.transitionToState(ctx, order.id, "Returned");

      if (isGraphQlErrorResult(transition)) {
        Logger.warn(
          `A(z) ${order.code} rendelés nem mozdítható Returned-ba: ${transition.message}`,
          LOG_CONTEXT
        );
      }
    }

    await this.connection
      .getRepository(ctx, GlsParcel)
      .update(
        { id: parcel.id },
        { problemNotifiedCode: action.status.code, problemNotifiedAt: new Date() }
      );

    await this.eventBus.publish(
      new GlsParcelProblemEvent(
        ctx,
        String(parcel.orderId),
        order.code,
        parcel.parcelNumber,
        action.status.code,
        action.status.description
      )
    );

    await this.orderService.addNoteToOrder(ctx, {
      id: parcel.orderId,
      isPublic: false,
      note: `GLS ${action.status.code}: ${action.status.description || "problémás állapot"} — a(z) ${parcel.parcelNumber} csomag. Részletek a MyGLS-ben.`,
    });
  }

  /**
   * The parcel waits at the pickup point: the buyer learns it once per
   * parcel in the order's own language (later arrival codes never repeat
   * it), the order carries a private note, and nothing moves — the
   * fulfillment is already Shipped (or the pre-handover hop above just
   * marked it so).
   */
  private async notifyArrival(
    ctx: RequestContext,
    parcel: GlsParcel,
    status: GlsParcelStatus
  ): Promise<void> {
    if (parcel.arrivalNotifiedAt !== null) {
      return;
    }

    const order = await this.connection
      .getRepository(ctx, Order)
      .findOne({ where: { id: parcel.orderId } });

    if (!order) {
      Logger.warn(
        `A(z) ${parcel.parcelNumber} GLS-csomag rendelése (${parcel.orderId}) nem található.`,
        LOG_CONTEXT
      );
      return;
    }

    await this.connection
      .getRepository(ctx, GlsParcel)
      .update({ id: parcel.id }, { arrivalNotifiedAt: new Date() });
    parcel.arrivalNotifiedAt = new Date();

    const arrivalCtx = await this.requestContextService.create({
      apiType: ctx.apiType,
      channelOrToken: ctx.channel,
      languageCode: VENDURE_LANGUAGE_CODES[orderLanguage(order)],
    });

    await this.eventBus.publish(
      new GlsParcelArrivedEvent(arrivalCtx, String(order.id), order.code, parcel.parcelNumber)
    );

    await this.orderService.addNoteToOrder(ctx, {
      id: parcel.orderId,
      isPublic: false,
      note: `A(z) ${parcel.parcelNumber} csomag átvehető a csomagponton (GLS ${status.code}: ${status.description || "átvételre vár"}).`,
    });
  }

  private async transition(
    ctx: RequestContext,
    parcel: GlsParcel,
    fulfillment: Fulfillment,
    state: "Shipped" | "Delivered"
  ): Promise<void> {
    const result = await this.fulfillmentService.transitionToState(ctx, fulfillment.id, state);

    if (isGraphQlErrorResult(result)) {
      const detail = `A(z) ${parcel.parcelNumber} GLS-csomag teljesítése nem állítható ${state} állapotba: ${result.message}`;
      Logger.error(detail, LOG_CONTEXT);
      await this.notifyParcelPollFailure(ctx, parcel, `transition:${state}`, detail);
    }
  }

  private async notifyParcelPollFailure(
    ctx: RequestContext,
    parcel: GlsParcel,
    dedupKey: string,
    detail: string
  ): Promise<void> {
    if (parcel.problemNotifiedCode === dedupKey) {
      return;
    }

    const order = await this.connection
      .getRepository(ctx, Order)
      .findOne({ where: { id: parcel.orderId } });

    if (!order) {
      Logger.warn(
        `A(z) ${parcel.parcelNumber} GLS-csomag rendelése (${parcel.orderId}) nem található.`,
        LOG_CONTEXT
      );
      return;
    }

    await this.connection
      .getRepository(ctx, GlsParcel)
      .update({ id: parcel.id }, { problemNotifiedCode: dedupKey, problemNotifiedAt: new Date() });
    parcel.problemNotifiedCode = dedupKey;

    await this.eventBus.publish(
      new GlsPollFailureEvent(ctx, detail, {
        id: String(parcel.orderId),
        code: order.code,
        parcelNumber: parcel.parcelNumber,
      })
    );

    await this.orderService.addNoteToOrder(ctx, {
      id: parcel.orderId,
      isPublic: false,
      note: detail,
    });
  }

  /**
   * The utánvét remainder GLS collected (ADR 0021 §5, amended 2026-11-30):
   * recorded as the exact deficit — the amount the label collected — with
   * the parcel number as its reference, through the settle-on-delivery leg
   * (DepositPaid straight into ArrangingAdditionalPayment; Shipped through
   * the empty Modifying hop), ending in PaymentSettled, where the végszámla
   * fires. One transaction: a refused step leaves the order where it was.
   * False when the order is not a deposit-bearing utánvét order in one of
   * those states — nothing is recorded then.
   */
  private async recordCollectedRemainder(ctx: RequestContext, parcel: GlsParcel): Promise<boolean> {
    return this.connection.withTransaction(ctx, async (txCtx) => {
      const order = await this.connection.getRepository(txCtx, Order).findOne({
        where: { id: parcel.orderId },
        relations: { shippingLines: { shippingMethod: true } },
      });
      const deposit = order?.shippingLines[0]?.shippingMethod?.customFields.deposit ?? 0;

      if (!order || deposit <= 0 || !REMAINDER_ENTRY_STATES.has(order.state)) {
        return false;
      }

      if (order.state === "Shipped") {
        await this.transitionOrder(txCtx, order, "Modifying");
      }

      await this.transitionOrder(txCtx, order, "ArrangingAdditionalPayment");

      const recorded = await this.orderService.addManualPaymentToOrder(txCtx, {
        orderId: order.id,
        method: COD_REMAINDER_METHOD,
        transactionId: parcel.parcelNumber,
        metadata: { role: "remainder", collectedBy: "GLS" },
      });

      if (isGraphQlErrorResult(recorded)) {
        throw new Error(
          `A(z) ${order.code} rendelés utánvétje nem rögzíthető: ${recorded.message}`
        );
      }

      await this.transitionOrder(txCtx, order, "PaymentSettled");

      Logger.info(
        `A(z) ${order.code} rendelés utánvétje rögzítve (GLS ${parcel.parcelNumber}).`,
        LOG_CONTEXT
      );

      return true;
    });
  }

  private async transitionOrder(
    ctx: RequestContext,
    order: Order,
    state: OrderState
  ): Promise<void> {
    const result = await this.orderService.transitionToState(ctx, order.id, state);

    if (isGraphQlErrorResult(result)) {
      throw new Error(
        `A(z) ${order.code} rendelés nem állítható ${state} állapotba: ${result.message}`
      );
    }
  }

  private async paymentsCoverTotal(ctx: RequestContext, parcel: GlsParcel): Promise<boolean> {
    const order = await this.connection
      .getRepository(ctx, Order)
      .findOne({ where: { id: parcel.orderId }, relations: { payments: { refunds: true } } });

    if (!order) {
      Logger.warn(
        `A(z) ${parcel.parcelNumber} GLS-csomag rendelése (${parcel.orderId}) nem található.`,
        LOG_CONTEXT
      );
      return false;
    }

    return (
      outstandingTotal({
        totalWithTax: order.totalWithTax,
        payments: order.payments.map(labelPayment),
      }) <= 0
    );
  }
}

function batches<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];

  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }

  return result;
}

function errorText(error: unknown): string {
  if (error instanceof GlsError) {
    return error.message;
  }

  return String(error);
}

function labelPayment(payment: Order["payments"][number]): LabelOrder["payments"][number] {
  return {
    state: payment.state,
    amount: payment.amount,
    refunds: payment.refunds.map((refund) => ({ state: refund.state, total: refund.total })),
  };
}

function labelOrder(order: Order): LabelOrder {
  return {
    code: order.code,
    currencyCode: order.currencyCode,
    totalWithTax: order.totalWithTax,
    state: order.state,
    deposit: order.shippingLines[0]?.shippingMethod?.customFields?.deposit ?? 0,
    shippingMethodCode: order.shippingLines[0]?.shippingMethod?.code,
    shippingAddress: order.shippingAddress,
    pickupPoint: order.customFields.pickupPoint ?? null,
    customerName: buyerName(order.customer),
    customerEmail: order.customer?.emailAddress,
    customerPhone: order.customer?.phoneNumber,
    payments: order.payments.map(labelPayment),
    lines: order.lines.map((l) => ({ id: String(l.id), quantity: l.quantity })),
    fulfillments: order.fulfillments.map((f) => ({ handlerCode: f.handlerCode, state: f.state })),
  };
}

/** The buyer's name the way the checkout composes recipient names: surname first. */
function buyerName(customer: Order["customer"]): string | undefined {
  const composed = [customer?.lastName, customer?.firstName]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(" ");

  return composed === "" ? undefined : composed;
}

function isParcelGone(error: unknown): boolean {
  return (
    error instanceof GlsError &&
    error.failure.kind === "rejected" &&
    error.failure.errors.every((e) => e.code === PARCEL_GONE_CODE)
  );
}

function glsFailureText(error: unknown): string {
  if (!(error instanceof GlsError)) {
    return String(error);
  }

  if (error.failure.kind === "rejected") {
    return error.failure.errors.map((e) => `${e.code}: ${e.description}`).join("; ");
  }

  return `nem válaszolt: ${error.failure.reason}`;
}

function createFailureText(error: unknown, orderCode: string): string {
  if (error instanceof GlsError && error.failure.kind === "unreachable") {
    return `A GLS nem válaszolt a címkekérésre (${error.failure.reason}). Lehet, hogy a csomag mégis létrejött: mielőtt újra próbálod, keresd meg a MyGLS-ben a(z) ${orderCode} hivatkozással.`;
  }

  return `A GLS nem hozta létre a címkét: ${glsFailureText(error)}`;
}
