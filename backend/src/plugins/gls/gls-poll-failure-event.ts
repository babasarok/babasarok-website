import { VendureEvent } from "@vendure/core";
import type { RequestContext } from "@vendure/core";

export interface GlsPollFailureOrder {
  id: string;
  code: string;
  parcelNumber: string;
}

export class GlsPollFailureEvent extends VendureEvent {
  constructor(
    readonly ctx: RequestContext,
    readonly detail: string,
    readonly order?: GlsPollFailureOrder
  ) {
    super();
  }
}
