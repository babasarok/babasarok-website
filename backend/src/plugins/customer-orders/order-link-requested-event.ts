import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * The buyer learns the order page exists: the recovery flow's email event,
 * carrying a context rebuilt at the order's language — the email plugin
 * renders the body template in the context's language.
 */
export class CustomerOrderLinkRequestedEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string
  ) {
    super();
  }
}
