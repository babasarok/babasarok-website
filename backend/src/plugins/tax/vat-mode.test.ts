import { describe, expect, it } from "vitest";
import {
  STANDARD_VAT_RATE_BY_COUNTRY,
  VatRateCountryCodeSchema,
  channelVatMode,
  configuredZoneCountry,
  effectiveVatRateFor,
  invoiceVat,
  orderVatMode,
  standardVatRateForCountry,
  vatPercentFor,
  vatRateAction,
  vatRateName,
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

describe("effectiveVatRateFor and vatRateName", () => {
  it("holds 0 under AAM and the country's standard rate under standard", () => {
    expect(effectiveVatRateFor("aam", "HU")).toBe(0);
    expect(effectiveVatRateFor("standard", "HU")).toBe(27);
  });

  it("rejects a country without a configured standard rate", () => {
    expect(() => effectiveVatRateFor("standard", "ZZ")).toThrow(/no standard VAT rate/i);
  });

  it("names the row after the country and the value it holds", () => {
    expect(vatRateName("HU", 27)).toBe("HU ÁFA 27%");
    expect(vatRateName("HU", 0)).toBe("HU ÁFA 0%");
  });
});

describe("configuredZoneCountry", () => {
  it("maps a zone with exactly one configured country", () => {
    expect(configuredZoneCountry(["HU"], STANDARD_VAT_RATE_BY_COUNTRY)).toBe("HU");
  });

  it("ignores unconfigured and repeated members", () => {
    expect(configuredZoneCountry(["HU", "DE"], STANDARD_VAT_RATE_BY_COUNTRY)).toBe("HU");
    expect(configuredZoneCountry(["HU", "HU"], STANDARD_VAT_RATE_BY_COUNTRY)).toBe("HU");
  });

  it("refuses a zone with none or several configured countries", () => {
    expect(configuredZoneCountry([], STANDARD_VAT_RATE_BY_COUNTRY)).toBeUndefined();
    expect(configuredZoneCountry(["DE"], STANDARD_VAT_RATE_BY_COUNTRY)).toBeUndefined();
    expect(configuredZoneCountry(["HU", "SK"], { HU: 27, SK: 23 })).toBeUndefined();
  });
});

describe("vatRateAction", () => {
  const desired = { value: 27, name: "HU ÁFA 27%" };

  it("creates when the zone has no row", () => {
    expect(vatRateAction(null, desired)).toEqual({ kind: "create", value: 27, name: "HU ÁFA 27%" });
  });

  it("keeps a row already at the effective rate", () => {
    expect(vatRateAction({ value: 27, enabled: true, name: "HU ÁFA 27%" }, desired)).toEqual({
      kind: "none",
    });
  });

  it("updates a stale, disabled or renamed row", () => {
    expect(vatRateAction({ value: 0, enabled: true, name: "HU ÁFA 0%" }, desired)).toEqual({
      kind: "update",
      value: 27,
      name: "HU ÁFA 27%",
    });
    expect(vatRateAction({ value: 27, enabled: false, name: "HU ÁFA 27%" }, desired)).toEqual({
      kind: "update",
      value: 27,
      name: "HU ÁFA 27%",
    });
    expect(vatRateAction({ value: 27, enabled: true, name: "Régi név" }, desired)).toEqual({
      kind: "update",
      value: 27,
      name: "HU ÁFA 27%",
    });
  });
});
