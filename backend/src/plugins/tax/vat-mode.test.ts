import { describe, expect, it } from "vitest";
import {
  STANDARD_VAT_RATE_BY_COUNTRY,
  VatRateCountryCodeSchema,
  channelVatMode,
  invoiceVat,
  orderVatMode,
  standardVatRateForCountry,
  vatPercentFor,
} from "./vat-mode";

const aamChannel = { customFields: { vatMode: "aam" } };
const standardChannel = { customFields: { vatMode: "standard" } };

describe("orderVatMode", () => {
  it("keeps the mode the order recorded at placement after the channel switched", () => {
    expect(orderVatMode({ customFields: { vatMode: "aam" } }, standardChannel)).toBe("aam");
  });

  it("follows the channel before the order records one", () => {
    expect(orderVatMode({ customFields: { vatMode: null } }, standardChannel)).toBe("standard");
    expect(orderVatMode({ customFields: {} }, aamChannel)).toBe("aam");
  });
});

describe("channelVatMode", () => {
  it("reads an unset or unknown channel value as AAM, the shop's status", () => {
    expect(channelVatMode({ customFields: { vatMode: null } })).toBe("aam");
    expect(channelVatMode({ customFields: { vatMode: "bogus" } })).toBe("aam");
  });
});

describe("standard VAT rates", () => {
  it("maps the configured Hungarian market rate and rejects an unconfigured market", () => {
    expect(standardVatRateForCountry("HU")).toBe(27);
    expect(() => standardVatRateForCountry("ZZ")).toThrow(/no standard VAT rate/i);
  });

  it("keeps the configured market codes and rate map aligned", () => {
    const configuredCountries = Object.keys(STANDARD_VAT_RATE_BY_COUNTRY);

    for (const countryCode of configuredCountries) {
      expect(VatRateCountryCodeSchema.safeParse(countryCode).success).toBe(true);
    }

    expect(VatRateCountryCodeSchema.safeParse("ZZ").success).toBe(false);
  });
});

describe("vatPercentFor and invoiceVat", () => {
  it("applies no VAT under AAM and marks the invoice line AAM", () => {
    expect(vatPercentFor("aam", 27)).toBe(0);
    expect(invoiceVat("aam", 27)).toEqual({ kind: "aam" });
  });

  it("uses the injected standard rate and prefers a line's own rate for invoices", () => {
    expect(vatPercentFor("standard", 23)).toBe(23);
    expect(invoiceVat("standard", 5)).toEqual({ kind: "rate", percent: 5 });
    expect(invoiceVat("standard", 23)).toEqual({ kind: "rate", percent: 23 });
  });
});
