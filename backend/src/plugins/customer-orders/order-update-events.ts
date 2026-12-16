import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * The order entered `ArrangingAdditionalPayment` from an owner-driven raise
 * (the unsettled-increase rule, update-triggers.ts): the buyer owes an
 * online payment. The GLS delivery's machine hop never publishes this — the
 * buyer pays at the door. The context is rebuilt at the order's language.
 */
export class CustomerAdditionalPaymentRequiredEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string
  ) {
    super();
  }
}

/**
 * The order returned to `DepositPaid` from a stay that raised the total
 * without paying it: the COD remainder the courier collects grew. The
 * context is rebuilt at the order's language.
 */
export class CustomerCodRemainderUpdatedEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string
  ) {
    super();
  }
}
