import { describe, expect, it } from "vitest";
import { STOREFRONTS } from "./storefront";

describe("storefront records", () => {
  it("keeps the HU storefront on the default HUF channel with HU delivery", () => {
    expect(STOREFRONTS.hu).toEqual({
      channel: { type: "default" },
      currencyCode: "HUF",
      deliveryCountries: ["HU"],
    });
  });

  it("defines the dark EUR storefront for Slovakia", () => {
    expect(STOREFRONTS.eur).toEqual({
      channel: { type: "named", code: "eur" },
      currencyCode: "EUR",
      deliveryCountries: ["SK"],
      availableLanguageCodes: ["en", "hu"],
    });
  });
});
