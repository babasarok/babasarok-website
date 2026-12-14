import { formatMoney as sharedFormatMoney, toMajorUnits } from "@babasarok/currency";
import { INTL_LOCALE, type Locale } from "@/lib/i18n";

export function majorUnits(amount: number, currencyCode: string): number {
  return toMajorUnits(amount, currencyCode);
}

export function formatMoney(amount: number, currencyCode: string, locale: Locale): string {
  return sharedFormatMoney(amount, currencyCode, INTL_LOCALE[locale]);
}

/** A priced option's tag next to its label: the added amount on top of the base. */
export function surcharge(minor: number, currencyCode: string, locale: Locale): string {
  return `+${formatMoney(minor, currencyCode, locale)}`;
}
