import { describe, expect, it } from "vitest";
import { currencyDigits, toMajorUnits, toMinorUnits } from "../shared/currency";
import { getCurrencyPrecision } from "../../node_modules/@vendure/dashboard/src/lib/utils/money-utils";

const CURRENCY_CODES = ["HUF", "EUR", "USD", "JPY", "CZK", "PLN", "RON"] as const;

function assertCurrencyCopiesAgree(
  currencyCode: string,
  operation: string,
  dashboardValue: number,
  sharedValue: number
): void {
  if (dashboardValue !== sharedValue) {
    throw new Error(
      `The two currency helper copies drifted for ${currencyCode} (${operation}); update patches/@vendure__dashboard.patch to match backend/src/shared/currency.ts.`
    );
  }
}

describe("dashboard currency precision drift guard", () => {
  it("matches the shared currency digit rule", () => {
    for (const currencyCode of CURRENCY_CODES) {
      assertCurrencyCopiesAgree(
        currencyCode,
        "fraction digits",
        getCurrencyPrecision(currencyCode, 0),
        currencyDigits(currencyCode)
      );
    }
  });

  it("keeps EUR and HUF minor-unit round-trips aligned", () => {
    const eurDigits = getCurrencyPrecision("EUR", 0);
    const eurMajor = 1999 / 10 ** eurDigits;
    const eurMinor = Math.round(19.99 * 10 ** eurDigits);

    assertCurrencyCopiesAgree("EUR", "minor-to-major", eurMajor, toMajorUnits(1999, "EUR"));
    assertCurrencyCopiesAgree("EUR", "major-to-minor", eurMinor, toMinorUnits(19.99, "EUR"));
    expect(eurMajor).toBe(19.99);
    expect(eurMinor).toBe(1999);

    const hufDigits = getCurrencyPrecision("HUF", 0);
    const hufMajor = 15_000 / 10 ** hufDigits;
    const hufMinor = Math.round(15_000 * 10 ** hufDigits);

    assertCurrencyCopiesAgree("HUF", "minor-to-major", hufMajor, toMajorUnits(15_000, "HUF"));
    assertCurrencyCopiesAgree("HUF", "major-to-minor", hufMinor, toMinorUnits(15_000, "HUF"));
    expect(hufMajor).toBe(15_000);
    expect(hufMinor).toBe(15_000);
  });
});
