import { formatMoney } from "../../shared/currency";

export function barionRemainingRefundMinorUnits(
  paymentAmountMinorUnits: number,
  previouslyRefundedMinorUnits: number
): number {
  return Math.max(0, paymentAmountMinorUnits - previouslyRefundedMinorUnits);
}

export function barionRefundLimitMessage(
  requestedMinorUnits: number,
  remainingMinorUnits: number,
  currencyCode: string
): string {
  return (
    `A kért visszatérítés összege (${formatMoney(requestedMinorUnits, currencyCode, "hu-HU")}) ` +
    `meghaladja a még visszatéríthető összeget (${formatMoney(remainingMinorUnits, currencyCode, "hu-HU")}).`
  );
}
