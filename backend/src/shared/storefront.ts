export const STOREFRONTS = {
  hu: {
    channel: { type: "home", code: "hu", token: "babasarok-hu" },
    currencyCode: "HUF",
    deliveryCountries: ["HU"],
    name: "HU",
  },
  eur: {
    channel: {
      type: "named",
      code: "eur",
      token: "f80dea9918e20c145d0af0e004fb27a37540070ece823bba",
    },
    currencyCode: "EUR",
    deliveryCountries: ["SK"],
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

export const STOREFRONT_DELIVERY_COUNTRIES: readonly string[] = [
  ...new Set(Object.values(STOREFRONTS).flatMap((storefront) => storefront.deliveryCountries)),
];
