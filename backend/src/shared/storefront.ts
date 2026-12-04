export const STOREFRONTS = {
  hu: {
    channel: { type: "default" },
    currencyCode: "HUF",
    deliveryCountries: ["HU"],
  },
  eur: {
    channel: { type: "named", code: "eur" },
    currencyCode: "EUR",
    deliveryCountries: ["SK"],
    availableLanguageCodes: ["en", "hu"],
  },
} as const;

export type StorefrontCode = keyof typeof STOREFRONTS;

export type StorefrontCurrencyCode = (typeof STOREFRONTS)[StorefrontCode]["currencyCode"];

export type StorefrontCountryCode =
  (typeof STOREFRONTS)[StorefrontCode]["deliveryCountries"][number];
