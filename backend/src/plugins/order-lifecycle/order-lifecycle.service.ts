import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import {
  EventBus,
  ID,
  isGraphQlErrorResult,
  Logger,
  Order,
  OrderService,
  OrderStateTransitionEvent,
  PaymentService,
  RequestContext,
  totalCoveredByPayments,
  TransactionalConnection,
} from "@vendure/core";
import { paymentArrangement } from "../../shared/arrangement";

const LOG_CONTEXT = "OrderLifecycleService";

@Injectable()
export class OrderLifecycleService implements OnApplicationBootstrap {
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly orderService: OrderService,
    private readonly paymentService: PaymentService,
    private readonly eventBus: EventBus
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.registerBlockingEventHandler({
      event: OrderStateTransitionEvent,
      id: "order-lifecycle-settle-covered-deposit",
      handler: (event) => this.settleCoveredDepositOrder(event),
    });
  }

  private async settleCoveredDepositOrder(event: OrderStateTransitionEvent): Promise<void> {
    if (event.fromState !== "Modifying" || event.toState !== "DepositPaid") {
      return;
    }

    const order = await this.connection.getRepository(event.ctx, Order).findOne({
      where: { id: event.order.id },
      relations: { payments: { refunds: true } },
    });

    if (order === null || totalCoveredByPayments(order) < order.totalWithTax) {
      return;
    }

    const transition = await this.orderService.transitionToState(
      event.ctx,
      order.id,
      "PaymentSettled"
    );

    if (isGraphQlErrorResult(transition)) {
      Logger.error(
        `A(z) ${order.code} rendelés fedezett lett a módosítás után, de nem mozdítható PaymentSettled-be: ${transition.message}`,
        LOG_CONTEXT
      );
      return;
    }

    event.order.state = transition.state;

    Logger.info(
      `A(z) ${order.code} rendelés végösszegét a rögzített fizetések lefedik — automatikusan PaymentSettled állapotba lépett.`,
      LOG_CONTEXT
    );
  }

  /**
   * Records the variant's deposit as a settled bank-transfer payment and
   * moves the order out of the un-shippable `ArrangingPayment` into
   * `DepositPaid`. The order-state path is payment-method-agnostic: a
   * deposit recorded here behaves exactly like one recorded from the
   * Barion callback.
   */
  async recordDepositPayment(
    ctx: RequestContext,
    orderId: ID,
    transactionId?: string,
    skipInvoice = false
  ): Promise<Order> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId },
      relations: { payments: true, shippingLines: { shippingMethod: true } },
    });

    if (!order) {
      throw new Error(`A(z) ${String(orderId)} azonosítójú rendelés nem található.`);
    }

    const arrangement = paymentArrangement(order);

    if (arrangement.kind !== "deposit") {
      throw new Error(
        `A(z) ${order.code} rendelés szállítási módja nem jár előleggel (teljes előre fizetés) — nincs mit rögzíteni.`
      );
    }

    if (order.state !== "ArrangingPayment") {
      throw new Error(
        `A(z) ${order.code} rendelés állapota ${order.state} — az előleg csak az ArrangingPayment állapotban rögzíthető.`
      );
    }

    const metadata: Record<string, unknown> = { role: "deposit" };

    if (skipInvoice) {
      metadata["skipInvoice"] = true;
    }

    await this.paymentService.createManualPayment(ctx, order, arrangement.deposit, {
      orderId: order.id,
      method: "bank-transfer",
      transactionId: transactionId ?? undefined,
      metadata,
    });

    const transition = await this.orderService.transitionToState(ctx, order.id, "DepositPaid");

    if (isGraphQlErrorResult(transition)) {
      throw new Error(
        `A(z) ${order.code} rendelés előlege rögzült, de nem mozdítható DepositPaid-ba: ${transition.message}`
      );
    }

    Logger.info(`A(z) ${order.code} rendelés előlege rögzítve, DepositPaid.`, LOG_CONTEXT);

    return transition;
  }
}
