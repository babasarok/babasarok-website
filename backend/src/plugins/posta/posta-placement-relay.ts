import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import {
  EventBus,
  Order,
  OrderStateTransitionEvent,
  TransactionalConnection,
} from "@vendure/core";

import { POSTA_METHOD_CODE } from "./posta-codes";
import { PostaOrderPlacedEvent } from "./posta-order-event";

const LOG_CONTEXT = "PostaPlacementRelay";

/**
 * Relays the placement of a Magyar Posta order into the owner's
 * decision-needed email event: the placement transition fires for every
 * order, and only a posta one emails the owner.
 *
 * Nest calls the bootstrap hook of a provider once, so the subscription is
 * the hook itself — no explicit wiring (a second subscription would email
 * the owner twice).
 */
@Injectable()
export class PostaPlacementRelayService implements OnApplicationBootstrap {
  constructor(
    private eventBus: EventBus,
    private connection: TransactionalConnection
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.ofType(OrderStateTransitionEvent).subscribe((event) => {
      void this.relay(event);
    });
  }

  private async relay(event: OrderStateTransitionEvent): Promise<void> {
    if (event.toState !== "ArrangingPayment" || event.fromState !== "AddingItems") {
      return;
    }

    try {
      await this.publish(event);
    } catch (error: unknown) {
      Logger.error(
        `A(z) ${event.order.code} Magyar Posta-rendelés értesítője nem ment ki: ` +
          (error instanceof Error ? error.message : String(error)),
        LOG_CONTEXT
      );
    }
  }

  private async publish(event: OrderStateTransitionEvent): Promise<void> {
    const order = await this.connection.getRepository(event.ctx, Order).findOne({
      where: { id: event.order.id },
      relations: { shippingLines: { shippingMethod: true } },
    });

    if (!order) {
      throw new Error(`A(z) ${event.order.code} rendelés nem található`);
    }

    if (order.shippingLines.at(0)?.shippingMethod.code !== POSTA_METHOD_CODE) {
      return;
    }

    await this.eventBus.publish(new PostaOrderPlacedEvent(event.ctx, String(order.id), order.code));
  }
}
