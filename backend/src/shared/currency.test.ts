import { describe, expect, it } from "vitest";
import { currencyDigits, formatMoney, toMajorUnits, toMinorUnits } from "./currency";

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
