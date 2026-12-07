import { describe, expect, it } from "vitest";
import {
  StorefrontOverrideCookieSchema,
  StorefrontResponseSchema,
  regionCountries,
  resolveStorefrontResponse,
  storefrontForCountry,
} from "./policy";

describe("storefront policy", () => {
  it("uses a valid override before the visitor country", () => {
    expect(resolveStorefrontResponse("HU", "eur", "eur-channel-token")).toEqual({
      storefront: "eur",
      currency: "EUR",
      token: "eur-channel-token",
    });
    expect(resolveStorefrontResponse("SK", "hu", "eur-channel-token")).toEqual({
      storefront: "hu",
      currency: "HUF",
      token: "babasarok-hu",
    });
  });

  it("selects Hungary and the EUR market from a valid country code", () => {
    expect(resolveStorefrontResponse("HU", undefined, "eur-channel-token")).toEqual({
      storefront: "hu",
      currency: "HUF",
      token: "babasarok-hu",
    });
    expect(resolveStorefrontResponse("SK", undefined, "eur-channel-token")).toEqual({
      storefront: "eur",
      currency: "EUR",
      token: "eur-channel-token",
    });
  });

  it.each([undefined, "", "XX", "T1", "USA", "RO", "DE"])(
    "does not select a storefront for unknown country %s",
    (country) => {
      expect(resolveStorefrontResponse(country, undefined, "eur-channel-token")).toEqual({
        storefront: null,
      });
    }
  );

  it("maps each supported delivery country to its storefront", () => {
    expect(storefrontForCountry("hu")).toBe("hu");
    expect(storefrontForCountry("SK")).toBe("eur");
    expect(storefrontForCountry("RO")).toBeUndefined();
  });

  it("lists one region option per supported delivery country", () => {
    expect(regionCountries()).toEqual([
      { country: "HU", storefront: "hu" },
      { country: "SK", storefront: "eur" },
    ]);
  });

  it("does not expose the EUR storefront without its channel token", () => {
    expect(resolveStorefrontResponse("SK", "")).toEqual({ storefront: null });
    expect(resolveStorefrontResponse("SK", "eur")).toEqual({ storefront: null });
  });

  it("validates endpoint responses and allow-listed override values", () => {
    expect(StorefrontResponseSchema.safeParse({ storefront: "eur", currency: "EUR" }).success).toBe(
      false
    );
    expect(StorefrontResponseSchema.safeParse({ storefront: "hu", currency: "HUF" }).success).toBe(
      false
    );
    expect(StorefrontOverrideCookieSchema.safeParse("hu").success).toBe(true);
    expect(StorefrontOverrideCookieSchema.safeParse("unknown").success).toBe(false);
  });
});
