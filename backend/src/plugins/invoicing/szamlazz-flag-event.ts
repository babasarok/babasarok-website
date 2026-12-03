import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * A Számlázz.hu situation only the owner can settle: from the receiver or
 * the sweep (the COD remainder's confirmation, an unissued document's IPN,
 * a partial or deadline-passed transfer) or from invoicing (a document
 * Számlázz.hu refused) — the note rides the order, the email this event.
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
