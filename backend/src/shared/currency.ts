export function currencyDigits(currencyCode: string): number {
  if (currencyCode === "HUF") {
    return 0;
  }

  const digits = new Intl.NumberFormat("en", {
    style: "currency",
    currency: currencyCode,
  }).resolvedOptions().maximumFractionDigits;

  if (digits === undefined) {
    throw new Error("Intl did not resolve currency fraction digits.");
  }

  return digits;
}

export function toMajorUnits(minor: number, currencyCode: string): number {
  return minor / 10 ** currencyDigits(currencyCode);
}

export function toMinorUnits(major: number, currencyCode: string): number {
  return Math.round(major * 10 ** currencyDigits(currencyCode));
}

export function formatMoney(minor: number, currencyCode: string, locale: string): string {
  const digits = currencyDigits(currencyCode);

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(toMajorUnits(minor, currencyCode));
}

/** The exact rational behind a VAT percent like 27 or 5.5, or null when the
 * value is not a finite non-negative decimal. */
function vatPercentFraction(vatPercent: number): { numerator: number; denominator: number } | null {
  const text = String(vatPercent);

  if (!/^\d+(\.\d+)?$/.test(text)) {
    return null;
  }

  const [whole = "", fraction = ""] = text.split(".");

  return { numerator: Number(whole + fraction), denominator: 10 ** fraction.length };
}

/** `numerator / denominator` rounded half-up, exactly — the operands stay
 * integers, so a true half never drifts below the tie the way a float
 * product does. */
function halfUpDiv(numerator: number, denominator: number): number {
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;

  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

/** The minor-unit amount with VAT added at `vatPercent` (a TaxRate row's
 * percent), rounded half-up to the currency's minor unit. */
export function withVatAt(minor: number, vatPercent: number): number {
  const percent = vatPercentFraction(vatPercent);

  if (percent === null) {
    return minor;
  }

  return halfUpDiv(
    minor * (100 * percent.denominator + percent.numerator),
    100 * percent.denominator
  );
}

/** The minor-unit amount with VAT removed at `vatPercent` (a TaxRate row's
 * percent), rounded half-up to the currency's minor unit. */
export function withoutVat(minor: number, vatPercent: number): number {
  const percent = vatPercentFraction(vatPercent);

  if (percent === null) {
    return minor;
  }

  return halfUpDiv(
    minor * 100 * percent.denominator,
    100 * percent.denominator + percent.numerator
  );
}
