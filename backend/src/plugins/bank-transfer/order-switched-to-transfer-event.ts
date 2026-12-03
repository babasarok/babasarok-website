import { VendureEvent } from "@vendure/core";
import type { ID, RequestContext } from "@vendure/core";

/**
 * The buyer switched a placed order from Barion to bank transfer: its
 * confirmation email carried no transfer details, so the buyer gets them
 * now, in the language of the request that switched.
 */
export class OrderSwitchedToTransferEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: ID
  ) {
    super();
  }
}
