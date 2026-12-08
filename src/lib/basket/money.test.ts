import { describe, expect, it, vi } from "vitest";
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

  it("prints forints without decimals where the browser's ICU formats HUF with two", () => {
    const RealNumberFormat = Intl.NumberFormat;
    const spy = vi.spyOn(Intl, "NumberFormat").mockImplementation(function twoDigitHuf(
      locale?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions
    ) {
      return new RealNumberFormat(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        ...options,
      });
    });

    try {
      expect(formatMoney(2500, "HUF")).not.toMatch(/,\d/);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps forints whole even when ICU claims a 2-digit minor unit", () => {
    const real = new Intl.NumberFormat("hu-HU", { style: "currency", currency: "HUF" });
    const spy = vi
      .spyOn(Intl.NumberFormat.prototype, "resolvedOptions")
      .mockReturnValue({ ...real.resolvedOptions(), maximumFractionDigits: 2 });

    try {
      expect(formatMoney(3500, "HUF")).toMatch(/3\s?500\s?Ft/);
      expect(majorUnits(3500, "HUF")).toBe(3500);
    } finally {
      spy.mockRestore();
    }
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
