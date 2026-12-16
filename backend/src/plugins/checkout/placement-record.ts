import type { OrderProcess, OrderTransitionData } from "@vendure/core";
import { messageLanguage } from "../../shared/messages";
import { generateOrderAccessToken } from "../customer-orders/order-access";
import { channelVatMode } from "../tax/vat-mode";
import { currentOriginDomain } from "./storefront-origin";

/**
 * Records who placed the order, in which language and under which VAT mode,
 * at the
 * `AddingItems → ArrangingPayment` transition. The state machine persists the
 * mutation in the transition's first save, before the placement event is
 * published.
 *
 * - `languageCode`: `ctx.languageCode` is the buyer's checkout language (the
 *   site sends it on every shop-API call) — the invoicing jobs and the
 *   buyer's GLS shipped email read it. Orders placed before the field (null)
 *   read as Hungarian (`orderLanguage`).
 * - `originDomain`: the site domain the browser's `Origin` header carries on
 *   the shop-API calls — the order emails' sender follows it, not the
 *   channel.
 * - `placementSessionId`: the placing shop session keeps the right to retry
 *   the Barion payment or switch to transfer after Vendure evicts the
 *   session's active-order pointer, even when the gateway refused every
 *   start (no intent row exists then).
 * - `vatMode`: the channel's VAT mode at this moment (plugins/tax) — the
 *   order's documents and corrections keep it after the owner switches.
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
    order.customFields.originDomain = currentOriginDomain();
    order.customFields.placementSessionId =
      ctx.session === undefined ? null : String(ctx.session.id);
    order.customFields.accessToken = generateOrderAccessToken();
    order.customFields.vatMode = channelVatMode(ctx.channel);

    return undefined;
  }
}
