import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * Barion money the owner has to act on: a payment the order no longer
 * takes (paid twice, an order out of the payable states — refund it in
 * Barion), or a card payment made after the switch to bank transfer. The
 * note rides the order, the email this event.
 */
export class BarionAlertEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string,
    readonly detail: string
  ) {
    super();
  }
}
