import type { OrderProcess, OrderTransitionData } from "@vendure/core";
import { messageLanguage } from "../../shared/messages";

/**
 * Records who placed the order and in which language, at the
 * `AddingItems → ArrangingPayment` transition. The state machine persists the
 * mutation in the transition's first save, before the placement event is
 * published.
 *
 * - `languageCode`: `ctx.languageCode` is the buyer's checkout language (the
 *   site sends it on every shop-API call) — the invoicing jobs and the
 *   buyer's GLS shipped email read it. Orders placed before the field (null)
 *   read as Hungarian (`orderLanguage`).
 * - `placementSessionId`: the placing shop session keeps the right to retry
 *   the Barion payment or switch to transfer after Vendure evicts the
 *   session's active-order pointer, even when the gateway refused every
 *   start (no intent row exists then).
 */
export class PlacementRecordProcess implements OrderProcess<string> {
  async onTransitionStart(
    fromState: string,
    toState: string,
    { ctx, order }: OrderTransitionData
  ): Promise<string | undefined> {
    if (fromState !== "AddingItems" || toState !== "ArrangingPayment") {
      return undefined;
    }

    order.customFields.languageCode = messageLanguage(ctx.languageCode);
    order.customFields.placementSessionId =
      ctx.session === undefined ? null : String(ctx.session.id);

    return undefined;
  }
}
