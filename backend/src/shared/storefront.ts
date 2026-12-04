export const STOREFRONTS = {
  hu: {
    channel: { type: "default" },
    currencyCode: "HUF",
    deliveryCountries: ["HU"],
    name: "HU",
  },
  eur: {
    channel: { type: "named", code: "eur" },
    currencyCode: "EUR",
    deliveryCountries: ["SK"],
    availableLanguageCodes: ["en", "hu"],
    name: "EUR",
  },
} as const;

export type StorefrontCode = keyof typeof STOREFRONTS;

export const BANK_TRANSFER_UNAVAILABLE_MESSAGE =
  "Bank transfer settles HUF orders only — the EUR storefront pays by Barion.";

/**
 * ADR 0022's MVP scope and the order-submission spec: bank transfer settles
 * HUF orders only — the EUR storefront is Barion prepay. The server refuses
 * the pending-order switch for a EUR order through this predicate (the
 * barion plugin), and the site hides the option through the same rule
 * (src/lib/basket/barion.ts re-exports it).
 */
export function bankTransferAvailable(currencyCode: string): boolean {
  return currencyCode === "HUF";
}

export type StorefrontCurrencyCode = (typeof STOREFRONTS)[StorefrontCode]["currencyCode"];

export type StorefrontCountryCode =
  (typeof STOREFRONTS)[StorefrontCode]["deliveryCountries"][number];

export function isStorefrontCode(value: string): value is StorefrontCode {
  return Object.hasOwn(STOREFRONTS, value);
}
