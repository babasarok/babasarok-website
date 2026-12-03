import { formatMoney as sharedFormatMoney, toMajorUnits } from "@babasarok/currency";

export function majorUnits(amount: number, currencyCode: string): number {
  return toMajorUnits(amount, currencyCode);
}

export function formatMoney(amount: number, currencyCode: string): string {
  return sharedFormatMoney(amount, currencyCode, "hu-HU");
}
