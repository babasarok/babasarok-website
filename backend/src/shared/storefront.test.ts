import { describe, expect, it } from "vitest";
import { isStorefrontCode, STOREFRONTS } from "./storefront";

describe("storefront records", () => {
  it("keeps the HU storefront on the default HUF channel with HU delivery", () => {
    expect(STOREFRONTS.hu).toEqual({
      channel: { type: "default" },
      currencyCode: "HUF",
      deliveryCountries: ["HU"],
      name: "HU",
    });
  });

  it("defines the dark EUR storefront for Slovakia", () => {
    expect(STOREFRONTS.eur).toEqual({
      channel: { type: "named", code: "eur" },
      currencyCode: "EUR",
      deliveryCountries: ["SK"],
      availableLanguageCodes: ["en", "hu"],
      name: "EUR",
    });
  });

  it("recognizes the record's codes and rejects other strings", () => {
    expect(isStorefrontCode("eur")).toBe(true);
    expect(isStorefrontCode("hu")).toBe(true);
    expect(isStorefrontCode("sk")).toBe(false);
  });
});
