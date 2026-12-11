import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

/**
 * A GLS parcel waits at the buyer's pickup point: the buyer learns it in
 * the order's own language, so the event carries the context rebuilt at
 * that language — the email plugin renders the body template in the
 * context's language.
 */
export class GlsParcelArrivedEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly orderId: string,
    readonly orderCode: string,
    readonly parcelNumber: string
  ) {
    super();
  }
}
