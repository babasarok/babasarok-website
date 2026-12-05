import { describe, expect, it } from "vitest";
import {
  currencyDigits,
  formatMoney,
  toMajorUnits,
  toMinorUnits,
  withVatAt,
  withoutVat,
} from "./currency";

describe("currencyDigits", () => {
  it("pins HUF to whole forints and follows ISO 4217 for other currencies", () => {
    expect(currencyDigits("HUF")).toBe(0);
    expect(currencyDigits("EUR")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
  });
});

describe("minor-unit conversion", () => {
  it("converts EUR cents and round-trips HUF whole forints", () => {
    expect(toMajorUnits(1999, "EUR")).toBe(19.99);
    expect(toMinorUnits(19.99, "EUR")).toBe(1999);
    expect(toMajorUnits(15_000, "HUF")).toBe(15_000);
    expect(toMinorUnits(15_000, "HUF")).toBe(15_000);
  });

  it("rounds converted major amounts to an integer minor amount", () => {
    expect(toMinorUnits(19.999, "EUR")).toBe(2000);
  });
});

describe("formatMoney", () => {
  it("formats each amount with the currency's fixed fraction digits", () => {
    expect(formatMoney(1999, "EUR", "en-GB")).toBe("€19.99");
    expect(formatMoney(15_000, "HUF", "hu-HU")).toBe(
      new Intl.NumberFormat("hu-HU", {
        style: "currency",
        currency: "HUF",
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(15_000)
    );
    expect(formatMoney(1500, "JPY", "ja-JP")).toBe("￥1,500");
  });
});

describe("VAT counterpart conversion", () => {
  it("adds VAT half-up on the exact decimal fraction", () => {
    expect(withVatAt(3500, 27)).toBe(4445);
    expect(withVatAt(1500, 23)).toBe(1845);
    expect(withVatAt(50, 15)).toBe(58);
    expect(withVatAt(1000, 5.5)).toBe(1055);
  });

  it("removes VAT half-up on the exact decimal fraction", () => {
    expect(withoutVat(4445, 27)).toBe(3500);
    expect(withoutVat(4446, 27)).toBe(3501);
    expect(withoutVat(2756, 27)).toBe(2170);
  });

  it("leaves the amount unchanged under AAM (0%)", () => {
    expect(withVatAt(3500, 0)).toBe(3500);
    expect(withoutVat(4445, 0)).toBe(4445);
  });
});
