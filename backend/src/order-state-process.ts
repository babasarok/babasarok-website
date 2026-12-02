/**
 * The order-state additions of ADR 0021 §4 (the deposit branch's custom
 * path). Default Vendure guards park a partially paid order in
 * `ArrangingPayment`, from which it cannot ship — the deposit branch needs
 * a state of its own:
 *
 * - **DepositPaid** — a deposit-role payment (the arrangement's deposit,
 *   whatever method recorded it) settled on a placed order. It behaves like
 *   a partially paid `PaymentSettled`: the GLS hand-over moves it on
 *   (`Shipped`/`PartiallyShipped`), delivery closes it, an early recorded
 *   remainder goes through `Modifying`/`ArrangingAdditionalPayment` to
 *   `PaymentSettled`, and cancellation is the owner's call.
 * - **Returned** — the GLS worker's flag when a parcel is actually returned
 *   to sender (problem codes 23/40); the automatic act stops at the flag.
 *   Owner exits: `Cancelled` (deposit kept per the refund policy) or back
 *   into the fulfillment path (`Shipped` after re-fulfillment).
 *
 * An owner's order modification opened on either state returns to it: the
 * default process lets `Modifying` exit only into its own states, so the way
 * back is added here, guarded to the state the order entered `Modifying` from.
 *
 * `Order.state` is a plain `String!` in the GraphQL schema, so the states
 * surface to both APIs without schema changes.
 */
declare module "@vendure/core/dist/service/helpers/order-state-machine/order-state" {
  interface OrderStates {
    DepositPaid: never;
    Returned: never;
  }
}

import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import {
  OrderHistoryEntry,
  TransactionalConnection,
  type ID,
  type Injector,
  type OrderProcess,
  type OrderTransitionData,
  type RequestContext,
} from "@vendure/core";
import { z } from "zod";

export type LifecycleOrderState = "DepositPaid" | "Returned";

const TransitionDataSchema = z.object({ from: z.string(), to: z.string() });

class LifecycleOrderProcess implements OrderProcess<LifecycleOrderState> {
  private connection: TransactionalConnection | undefined;

  readonly transitions: OrderProcess<LifecycleOrderState>["transitions"] = {
    ArrangingPayment: {
      // Deposits ride every recording path (the Barion callback, the IPN,
      // the dashboard): the order leaves the un-shippable ArrangingPayment
      // for DepositPaid — payment-method-agnostic.
      to: ["DepositPaid"],
    },
    DepositPaid: {
      to: [
        "PaymentSettled",
        "PartiallyShipped",
        "Shipped",
        "PartiallyDelivered",
        "Delivered",
        "Cancelled",
        "Modifying",
        "ArrangingAdditionalPayment",
      ],
    },
    Shipped: {
      // The GLS worker's entry into Returned on returned-to-sender parcels
      // (problem codes 23/40) — merged onto the default process's Shipped
      // exits.
      to: ["Returned"],
    },
    Returned: {
      to: ["Cancelled", "Shipped", "Modifying"],
    },
    Modifying: {
      // The way back to the custom state the modification was entered from
      // (the default process offers only its own states).
      to: ["DepositPaid", "Returned"],
    },
  };

  init(injector: Injector): void {
    this.connection = injector.get(TransactionalConnection);
  }

  async onTransitionStart(
    fromState: string,
    toState: string,
    { ctx, order }: OrderTransitionData
  ): Promise<string | undefined> {
    if (fromState !== "Modifying" || (toState !== "DepositPaid" && toState !== "Returned")) {
      return undefined;
    }

    if ((await this.stateBeforeModifying(ctx, order.id)) === toState) {
      return undefined;
    }

    return `A módosítás csak abba az állapotba térhet vissza, amelyből indult (${toState} nem az).`;
  }

  /** The state the order entered its current `Modifying` from, read from its history. */
  private async stateBeforeModifying(
    ctx: RequestContext,
    orderId: ID
  ): Promise<string | undefined> {
    if (this.connection === undefined) {
      return undefined;
    }

    const entries = await this.connection.getRepository(ctx, OrderHistoryEntry).find({
      where: { order: { id: orderId }, type: HistoryEntryType.ORDER_STATE_TRANSITION },
      order: { createdAt: "DESC", id: "DESC" },
    });

    for (const entry of entries) {
      const transition = TransitionDataSchema.safeParse(entry.data);

      if (transition.success && transition.data.to === "Modifying") {
        return transition.data.from;
      }
    }

    return undefined;
  }
}

export const lifecycleOrderProcess = new LifecycleOrderProcess();
