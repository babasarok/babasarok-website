import { describe, expect, it } from "vitest";
import { destinationCountryIsEligible } from "./destination-country-shipping-checker";

describe("destination country shipping eligibility", () => {
  it("allows a destination listed by the shipping method", () => {
    expect(destinationCountryIsEligible("SK", ["SK"])).toBe(true);
  });

  it("rejects destinations outside the shipping method's country list", () => {
    expect(destinationCountryIsEligible("HU", ["SK"])).toBe(false);
  });

  it("rejects orders without a shipping destination", () => {
    expect(destinationCountryIsEligible(undefined, ["SK"])).toBe(false);
    expect(destinationCountryIsEligible(null, ["SK"])).toBe(false);
  });
});
