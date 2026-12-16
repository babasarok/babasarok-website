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
 * - **`ArrangingPayment → Modifying`** — the Magyar Posta dummy's switch
 *   (docs/specs/magyar-posta.md): a posta order can change its shipping
 *   method only through a modification, and the owner makes the switch
 *   while the order is unpaid — the buyer then pays the corrected total, no
 *   refund needed. The way back is the state the modification was entered
 *   from, like the custom states' returns.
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
  Order,
  OrderHistoryEntry,
  OrderModification,
  Payment,
  totalCoveredByPayments,
  TransactionalConnection,
  type ID,
  type Injector,
  type OrderProcess,
  type OrderTransitionData,
  type RequestContext,
} from "@vendure/core";
import { z } from "zod";
import { depositTransitionRefusal } from "./plugins/order-lifecycle/deposit-transition";
import { modificationExitRefusal } from "./plugins/order-lifecycle/modification-settlement";
import { paymentArrangement } from "./shared/arrangement";

type LifecycleOrderState = "DepositPaid" | "Returned";

const TransitionDataSchema = z.object({ from: z.string(), to: z.string() });

/** The states an order modification can return to: the custom ones and the one the Magyar Posta switch enters from. */
const MODIFYING_RETURN_STATES = ["DepositPaid", "Returned", "ArrangingPayment"] as const;
const MODIFYING_RETURN_STATE_SET: ReadonlySet<string> = new Set(MODIFYING_RETURN_STATES);

class LifecycleOrderProcess implements OrderProcess<LifecycleOrderState> {
  private connection: TransactionalConnection | undefined;

  readonly transitions: OrderProcess<LifecycleOrderState>["transitions"] = {
    ArrangingPayment: {
      // Deposits ride every recording path (the Barion callback, the IPN,
      // the dashboard): the order leaves the un-shippable ArrangingPayment
      // for DepositPaid — payment-method-agnostic. Modifying serves the
      // Magyar Posta dummy's shipping-method switch on the unpaid order.
      to: ["DepositPaid", "Modifying"],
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
      // The way back to the state the modification was entered from
      // (the default process offers only its own states).
      to: [...MODIFYING_RETURN_STATES],
      // The exit into ArrangingAdditionalPayment is NOT listed here on
      // purpose: the default process already carries it (the process
      // transition lists are concat-merged), and listing it again would
      // duplicate the target in the order's `nextStates`. It is the one
      // Modifying exit the return-state rule below never restricts — the
      // deficit's money reaches it later (the customer order page's
      // payment, the COD remainder collected at delivery).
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
    if (fromState !== "Modifying" && toState === "DepositPaid") {
      return this.depositPaymentRefusal(ctx, order.id);
    }

    if (fromState !== "Modifying") {
      return undefined;
    }

    const paymentRefusal = await this.modificationPaymentRefusal(ctx, order, toState);

    if (paymentRefusal !== undefined) {
      return paymentRefusal;
    }

    if (!MODIFYING_RETURN_STATE_SET.has(toState)) {
      return undefined;
    }

    if ((await this.stateBeforeModifying(ctx, order.id)) === toState) {
      return undefined;
    }

    return `A módosítás csak abba az állapotba térhet vissza, amelyből indult (${toState} nem az).`;
  }

  /**
   * Vendure's `checkModificationPayments` (switched off in the config), with
   * a decrease settled without a refund while the money paid stays within
   * the order's new total — a COD deposit order's decrease comes off the
   * unpaid remainder (the patched OrderModifier requires no refund there).
   */
  private async modificationPaymentRefusal(
    ctx: RequestContext,
    order: Order,
    toState: string
  ): Promise<string | undefined> {
    if (this.connection === undefined) {
      return undefined;
    }

    const modifications = await this.connection.getRepository(ctx, OrderModification).find({
      where: { order: { id: order.id } },
      relations: { refund: true, payment: true },
    });
    const payments = await this.connection.getRepository(ctx, Payment).find({
      where: { order: { id: order.id } },
      relations: { refunds: true },
    });

    const paid = totalCoveredByPayments(new Order({ payments }));
    let skipAdditionalPayment = false;

    if (toState === "ArrangingAdditionalPayment") {
      const previous = await this.stateBeforeModifying(ctx, order.id);

      if (previous === "ArrangingPayment") {
        skipAdditionalPayment = true;
      } else if (previous === "DepositPaid") {
        const loaded = await this.connection.getRepository(ctx, Order).findOne({
          where: { id: order.id },
          relations: { shippingLines: { shippingMethod: true } },
        });

        if (loaded !== null) {
          const arrangement = paymentArrangement(loaded);

          skipAdditionalPayment = arrangement.kind === "deposit" && paid >= arrangement.deposit;
        }
      }
    }

    return modificationExitRefusal(
      toState,
      modifications.map((modification) => ({
        priceChange: modification.priceChange,
        hasPayment: modification.payment != null,
        hasRefund: modification.refund != null,
      })),
      paid,
      order.totalWithTax,
      skipAdditionalPayment
    );
  }

  /**
   * The deposit branch's `ArrangingPayment → DepositPaid` guard (ADR 0021
   * §4): the transition stands only when the order's arrangement is a
   * deposit and the deposit itself is settled.
   */
  private async depositPaymentRefusal(
    ctx: RequestContext,
    orderId: ID
  ): Promise<string | undefined> {
    if (this.connection === undefined) {
      return undefined;
    }

    const loaded = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId },
      relations: { shippingLines: { shippingMethod: true }, payments: { refunds: true } },
    });

    if (loaded === null) {
      return undefined;
    }

    return depositTransitionRefusal(
      paymentArrangement(loaded),
      totalCoveredByPayments(loaded, "Settled")
    );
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
