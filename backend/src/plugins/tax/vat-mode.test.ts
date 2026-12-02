import { describe, expect, it } from "vitest";
import { channelVatMode, invoiceVat, orderVatMode, vatPercentFor } from "./vat-mode";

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

describe("vatPercentFor and invoiceVat", () => {
  it("applies no VAT under AAM and marks the invoice line AAM", () => {
    expect(vatPercentFor("aam")).toBe(0);
    expect(invoiceVat("aam", 27)).toEqual({ kind: "aam" });
  });

  it("applies the line's own rate under standard, 27% for a line without one", () => {
    expect(vatPercentFor("standard")).toBe(27);
    expect(invoiceVat("standard", 5)).toEqual({ kind: "rate", percent: 5 });
    expect(invoiceVat("standard")).toEqual({ kind: "rate", percent: 27 });
  });
});
