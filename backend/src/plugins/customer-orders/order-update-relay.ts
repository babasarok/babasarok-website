import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { z } from "zod";
import {
  EventBus,
  Order,
  OrderHistoryEntry,
  OrderModification,
  OrderStateTransitionEvent,
  RequestContextService,
  totalCoveredByPayments,
  TransactionalConnection,
} from "@vendure/core";
import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import type { RequestContext } from "@vendure/core";
import { VENDURE_LANGUAGE_CODES } from "../../language-codes";
import { paymentArrangement } from "../../shared/arrangement";
import { orderLanguage } from "../../shared/messages";
import {
  CustomerAdditionalPaymentRequiredEvent,
  CustomerCodRemainderUpdatedEvent,
} from "./order-update-events";
import {
  additionalPaymentUpdateWanted,
  codRemainderUpdateWanted,
  type StayFacts,
} from "./update-triggers";

const LOG_CONTEXT = "CustomerOrderUpdateRelay";

const TransitionDataSchema = z.object({ from: z.string(), to: z.string() });

/**
 * Relays an order's exit from `Modifying` into the buyer's two modification
 * emails, gated by the update triggers (an unsettled raise, an unpaid
 * raise on a COD order). The GLS settle-on-delivery hop passes through
 * `Modifying` with no modification at all and publishes nothing. Each
 * published event carries a context rebuilt at the order's language.
 */
@Injectable()
export class CustomerOrderUpdateRelay implements OnApplicationBootstrap {
  constructor(
    private readonly eventBus: EventBus,
    private readonly connection: TransactionalConnection,
    private readonly requestContextService: RequestContextService
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.ofType(OrderStateTransitionEvent).subscribe((event) => {
      void this.relay(event);
    });
  }

  private async relay(event: OrderStateTransitionEvent): Promise<void> {
    if (event.fromState !== "Modifying") {
      return;
    }

    if (
      event.toState !== "ArrangingAdditionalPayment" &&
      event.toState !== "DepositPaid" &&
      event.toState !== "ArrangingPayment"
    ) {
      return;
    }

    try {
      await this.publish(event);
    } catch (error: unknown) {
      Logger.error(
        `A(z) ${event.order.code} rendelés módosítás e-mailje nem ment ki: ` +
          (error instanceof Error ? error.message : String(error)),
        LOG_CONTEXT
      );
    }
  }

  private async publish(event: OrderStateTransitionEvent): Promise<void> {
    const order = await this.connection.getRepository(event.ctx, Order).findOne({
      where: { id: event.order.id },
      relations: { payments: { refunds: true }, shippingLines: { shippingMethod: true } },
    });

    if (order === null) {
      Logger.error(
        `A(z) ${String(event.order.id)} azonosítójú rendelés nem található a módosítás e-mailhez.`,
        LOG_CONTEXT
      );
      return;
    }

    const stay = await this.stayFacts(event.ctx, order);

    if (stay === null) {
      return;
    }

    const orderId = String(order.id);
    const orderCtx = await orderContext(event.ctx, this.requestContextService, order);
    const deficit = Math.max(0, stay.orderTotal - stay.paid);

    if (
      event.toState === "ArrangingAdditionalPayment" &&
      deficit > 0 &&
      additionalPaymentUpdateWanted(stay)
    ) {
      await this.eventBus.publish(
        new CustomerAdditionalPaymentRequiredEvent(orderCtx, orderId, order.code)
      );
    }

    const codDepositUnpaid =
      event.toState === "ArrangingPayment" && paymentArrangement(order).kind === "deposit";

    if ((event.toState === "DepositPaid" || codDepositUnpaid) && codRemainderUpdateWanted(stay)) {
      await this.eventBus.publish(
        new CustomerCodRemainderUpdatedEvent(orderCtx, orderId, order.code)
      );
    }
  }

  /**
   * The facts the exit gate itself weighs: every modification of the current
   * `Modifying` stay (saved after the order entered it), the money paid and
   * the order's total. Null when the stay's entry cannot be found — nothing
   * is emailed on an unreadable stay.
   */
  private async stayFacts(ctx: RequestContext, order: Order): Promise<StayFacts | null> {
    const entries = await this.connection.getRepository(ctx, OrderHistoryEntry).find({
      where: { order: { id: order.id }, type: HistoryEntryType.ORDER_STATE_TRANSITION },
      order: { createdAt: "DESC", id: "DESC" },
    });

    let enteredModifyingAt: Date | undefined;

    for (const entry of entries) {
      const transition = TransitionDataSchema.safeParse(entry.data);

      if (transition.success && transition.data.to === "Modifying") {
        enteredModifyingAt = entry.createdAt;
        break;
      }
    }

    if (enteredModifyingAt === undefined) {
      return null;
    }

    const enteredAt = enteredModifyingAt;
    const modifications = await this.connection.getRepository(ctx, OrderModification).find({
      where: { order: { id: order.id } },
      relations: { payment: true, refund: true },
    });

    return {
      modifications: modifications
        .filter((modification) => modification.createdAt >= enteredAt)
        .map((modification) => ({
          priceChange: modification.priceChange,
          hasPayment: modification.payment != null,
          hasRefund: modification.refund != null,
          paymentAmount: modification.payment?.amount ?? 0,
        })),
      paid: totalCoveredByPayments(order),
      orderTotal: order.totalWithTax,
    };
  }
}

async function orderContext(
  ctx: RequestContext,
  requestContextService: RequestContextService,
  order: Order
): Promise<RequestContext> {
  return requestContextService.create({
    apiType: ctx.apiType,
    channelOrToken: ctx.channel,
    languageCode: VENDURE_LANGUAGE_CODES[orderLanguage(order)],
  });
}
