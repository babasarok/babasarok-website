import { describe, expect, it } from "vitest";
import { isStorefrontCode, STOREFRONTS } from "./storefront";

describe("storefront records", () => {
  it("keeps the HU storefront on its own HUF channel with HU delivery", () => {
    expect(STOREFRONTS.hu).toEqual({
      channel: { type: "home", code: "hu", token: "babasarok-hu" },
      currencyCode: "HUF",
      deliveryCountries: ["HU"],
      name: "HU",
    });
  });

  it("defines the EUR storefront for Slovakia", () => {
    expect(STOREFRONTS.eur).toEqual({
      channel: {
        type: "named",
        code: "eur",
        token: "f80dea9918e20c145d0af0e004fb27a37540070ece823bba",
      },
      currencyCode: "EUR",
      deliveryCountries: ["SK"],
      name: "EUR",
    });
  });

  it("recognizes the record's codes and rejects other strings", () => {
    expect(isStorefrontCode("eur")).toBe(true);
    expect(isStorefrontCode("hu")).toBe(true);
    expect(isStorefrontCode("sk")).toBe(false);
  });
});
