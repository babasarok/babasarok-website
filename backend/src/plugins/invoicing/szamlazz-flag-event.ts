import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * The receiver or the sweep flagged a payment situation to the owner (the
 * COD remainder's confirmation, an unissued document's IPN, a partial or
 * deadline-passed transfer) — the note rides the order, the email this event.
 */
export class SzamlazzFlagEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string,
    readonly detail: string
  ) {
    super();
  }
}
