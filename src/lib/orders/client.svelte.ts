import { PUBLIC_VENDURE_API_URL } from "astro:env/client";
import { createTokenStore } from "@/lib/basket/storage";
import { pageLanguageCode } from "@/lib/vendure/client";
import { waitForStorefrontSelection } from "@/lib/storefront/client";
import { createOrdersApi } from "./api";

/**
 * The customer-order API singleton for the browser islands. The order view is
 * user-specific, so it is fetched client-side only (ADR 0017's exception for
 * Vendure data the shell cannot prerender). Sharing the basket's token store
 * sends the placing session's bearer token so the buyer's own browser opens
 * the order immediately after checkout without an extra recovery link.
 */
export const ordersApi = createOrdersApi({
  fetch: (input, init) => fetch(input, init),
  apiUrl: PUBLIC_VENDURE_API_URL,
  languageCode: () => pageLanguageCode(globalThis.location.pathname),
  getStorefront: waitForStorefrontSelection,
  tokens: createTokenStore(),
});
