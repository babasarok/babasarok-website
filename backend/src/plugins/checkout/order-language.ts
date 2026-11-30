import type { OrderProcess, OrderTransitionData } from "@vendure/core";
import { messageLanguage } from "../../shared/messages";

/**
 * Records the placement's language on the order: `ctx.languageCode` at the
 * `AddingItems → ArrangingPayment` transition is the buyer's checkout
 * language (the site sends it on every shop-API call). The state machine
 * persists the mutation in the transition's first save, before the placement
 * event is published — the invoicing jobs and the buyer's GLS shipped email
 * read the order's language from here. Orders placed before the field (null)
 * read as Hungarian (`orderLanguage`).
 */
export class PlacementLanguageProcess implements OrderProcess<string> {
  async onTransitionStart(
    fromState: string,
    toState: string,
    { ctx, order }: OrderTransitionData
  ): Promise<string | undefined> {
    if (fromState !== "AddingItems" || toState !== "ArrangingPayment") {
      return undefined;
    }

    order.customFields.languageCode = messageLanguage(ctx.languageCode);

    return undefined;
  }
}
