export const STOREFRONTS = {
  hu: {
    channel: { type: "home", code: "hu", token: "babasarok-hu" },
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

export type StorefrontCurrencyCode = (typeof STOREFRONTS)[StorefrontCode]["currencyCode"];

export type StorefrontCountryCode =
  (typeof STOREFRONTS)[StorefrontCode]["deliveryCountries"][number];

export function isStorefrontCode(value: string): value is StorefrontCode {
  return Object.hasOwn(STOREFRONTS, value);
}
