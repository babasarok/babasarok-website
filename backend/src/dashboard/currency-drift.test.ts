import { afterEach, describe, expect, it, vi } from "vitest";
import { currencyDigits, toMajorUnits, toMinorUnits } from "../shared/currency";
import { getCurrencyStoragePrecision } from "../../node_modules/@vendure/dashboard/src/lib/utils/money-utils";
import { currencyFractionDigits } from "../../../node_modules/.pnpm/node_modules/@vendure-io/ui/src/components/molecules/money";

const CURRENCY_CODES = ["HUF", "EUR", "USD", "JPY", "CZK", "PLN", "RON"] as const;
const SHARED_CURRENCY_DIGITS = CURRENCY_CODES.map((currencyCode) => ({
  currencyCode,
  digits: currencyDigits(currencyCode),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

function assertCurrencyCopiesAgree(
  currencyCode: string,
  operation: string,
  dashboardValue: number,
  sharedValue: number
): void {
  if (dashboardValue !== sharedValue) {
    throw new Error(
      `The ${operation} helper drifted for ${currencyCode}; update patches/@vendure__dashboard.patch or patches/@vendure-io__ui.patch to match backend/src/shared/currency.ts.`
    );
  }
}

describe("dashboard money scaling drift guard", () => {
  it("matches both dashboard scaling helpers to the shared storage digit rule", () => {
    for (const { currencyCode, digits } of SHARED_CURRENCY_DIGITS) {
      assertCurrencyCopiesAgree(
        currencyCode,
        "dashboard input-scaling",
        getCurrencyStoragePrecision(currencyCode, 0),
        digits
      );
      assertCurrencyCopiesAgree(
        currencyCode,
        "@vendure-io/ui Money scaling",
        currencyFractionDigits(currencyCode),
        digits
      );
    }
  });

  it("keeps HUF Money scaling at zero when Intl reports two fraction digits", () => {
    const hufStorageDigits = currencyDigits("HUF");
    const hufIntlOptions = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "HUF",
    }).resolvedOptions();

    vi.spyOn(Intl.NumberFormat.prototype, "resolvedOptions").mockReturnValue({
      ...hufIntlOptions,
      maximumFractionDigits: 2,
    });

    assertCurrencyCopiesAgree(
      "HUF",
      "@vendure-io/ui Money scaling",
      currencyFractionDigits("HUF"),
      hufStorageDigits
    );

    const major = 14_200 / 10 ** currencyFractionDigits("HUF");
    const minor = Math.round(major * 10 ** currencyFractionDigits("HUF"));

    expect(major).toBe(14_200);
    expect(minor).toBe(14_200);
  });

  it("keeps EUR cents and whole HUF amounts aligned through Money scaling", () => {
    const eurDigits = currencyFractionDigits("EUR");
    const eurMajor = 1999 / 10 ** eurDigits;
    const eurMinor = Math.round(19.99 * 10 ** eurDigits);

    assertCurrencyCopiesAgree(
      "EUR",
      "@vendure-io/ui Money minor-to-major",
      eurMajor,
      toMajorUnits(1999, "EUR")
    );
    assertCurrencyCopiesAgree(
      "EUR",
      "@vendure-io/ui Money major-to-minor",
      eurMinor,
      toMinorUnits(19.99, "EUR")
    );
    expect(eurMajor).toBe(19.99);
    expect(eurMinor).toBe(1999);

    const hufDigits = currencyFractionDigits("HUF");
    const hufMajor = 14_200 / 10 ** hufDigits;
    const hufMinor = Math.round(hufMajor * 10 ** hufDigits);

    assertCurrencyCopiesAgree(
      "HUF",
      "@vendure-io/ui Money minor-to-major",
      hufMajor,
      toMajorUnits(14_200, "HUF")
    );
    assertCurrencyCopiesAgree(
      "HUF",
      "@vendure-io/ui Money major-to-minor",
      hufMinor,
      toMinorUnits(hufMajor, "HUF")
    );
    expect(hufMajor).toBe(14_200);
    expect(hufMinor).toBe(14_200);
  });
});
