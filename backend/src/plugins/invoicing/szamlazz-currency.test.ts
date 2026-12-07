import { describe, expect, it } from "vitest";
import { currencyCodeOfSzamlazz, szamlazzCurrencyOf } from "./szamlazz-currency";

describe("the Számlázz.hu currency names", () => {
  it("names the forint Ft and every other currency by its ISO code", () => {
    expect(szamlazzCurrencyOf("HUF")).toBe("Ft");
    expect(szamlazzCurrencyOf("EUR")).toBe("EUR");
  });

  it("reads back what it writes", () => {
    for (const currencyCode of ["HUF", "EUR"]) {
      expect(currencyCodeOfSzamlazz(szamlazzCurrencyOf(currencyCode))).toBe(currencyCode);
    }
  });
});
