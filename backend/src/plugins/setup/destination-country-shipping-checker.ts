import { LanguageCode, ShippingEligibilityChecker } from "@vendure/core";

export const DESTINATION_COUNTRY_SHIPPING_CHECKER_CODE = "destination-country-in-list";

export function destinationCountryIsEligible(
  countryCode: string | null | undefined,
  allowedCountries: readonly string[]
): boolean {
  if (countryCode === undefined || countryCode === null) {
    return false;
  }

  return allowedCountries.includes(countryCode);
}

export const destinationCountryShippingChecker = new ShippingEligibilityChecker({
  code: DESTINATION_COUNTRY_SHIPPING_CHECKER_CODE,
  description: [
    {
      languageCode: LanguageCode.en,
      value: "Allows shipping only to the configured destination countries",
    },
  ],
  args: {
    countryCodes: { type: "string", list: true, required: true },
  },
  check: (_ctx, order, args) =>
    destinationCountryIsEligible(order.shippingAddress.countryCode, args.countryCodes),
});
