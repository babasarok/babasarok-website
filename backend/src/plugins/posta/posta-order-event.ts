import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * A Magyar Posta order was placed: the owner learns it needs her decision —
 * offer the buyer the GLS switch or cancel the order. The email is the
 * owner's Hungarian one, so the context needs no language rebuild.
 */
export class PostaOrderPlacedEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string
  ) {
    super();
  }
}
