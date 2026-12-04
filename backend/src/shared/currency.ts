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
