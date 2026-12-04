import { describe, expect, it } from "vitest";
import { formatMoney, majorUnits, surcharge } from "./money";

describe("formatMoney", () => {
  it("formats HUF as whole forints with the Ft suffix", () => {
    expect(formatMoney(15_000, "HUF")).toBe(
      new Intl.NumberFormat("hu-HU", {
        style: "currency",
        currency: "HUF",
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(15_000)
    );
    expect(formatMoney(15_000, "HUF").endsWith("Ft")).toBe(true);
  });

  it("formats EUR amounts at two decimals, from minor units", () => {
    const formatted = formatMoney(1999, "EUR");

    expect(formatted).toContain("19,99");
    expect(formatted.endsWith("Ft")).toBe(false);
  });

  it("leaves a HUF amount's value unchanged through the round trip", () => {
    expect(majorUnits(15_000, "HUF")).toBe(15_000);
    expect(majorUnits(1999, "EUR")).toBe(19.99);
  });
});

describe("surcharge", () => {
  it("marks an option's added amount with a plus sign", () => {
    expect(surcharge(15_000, "HUF").startsWith("+")).toBe(true);
    expect(surcharge(15_000, "HUF").endsWith("Ft")).toBe(true);
  });

  it("keeps EUR surcharges at two decimals", () => {
    expect(surcharge(250, "EUR")).toContain("+2,50");
    expect(surcharge(1999, "EUR")).toContain("+19,99");
  });
});
