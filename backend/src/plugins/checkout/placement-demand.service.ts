import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { EventBus, OrderStateTransitionEvent } from "@vendure/core";
import { z } from "zod";
import { bankTransferDemand } from "../../bank-transfer-handler";
import { OrderDemandChosenEvent } from "../invoicing/order-demand-chosen-event";

const PaymentChoice = z.enum(["barion", "bank-transfer"]);

/**
 * A fresh Átutalás placement's demand (ADR 0021 §2, §6): the checkout saves
 * the payment step's choice onto the order, so the placement transition is
 * where the choice becomes a server-side fact — the díjbekérő fires through
 * the demand seam, the same event the pending-order switch publishes.
 */
@Injectable()
export class PlacementDemandService implements OnApplicationBootstrap {
  constructor(private eventBus: EventBus) {}

  onApplicationBootstrap(): void {
    this.eventBus.ofType(OrderStateTransitionEvent).subscribe((event) => {
      this.publishDemand(event);
    });
  }

  private publishDemand(event: OrderStateTransitionEvent): void {
    if (event.fromState !== "AddingItems" || event.toState !== "ArrangingPayment") {
      return;
    }

    const parsed = PaymentChoice.safeParse(event.order.customFields.paymentChoice);

    if (!parsed.success || parsed.data !== "bank-transfer") {
      return;
    }

    void this.eventBus.publish(new OrderDemandChosenEvent(event.order.code, bankTransferDemand));
  }
}
