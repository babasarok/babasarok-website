/**
 * Vendure's `checkModificationPayments` rule, deposit-aware: a modification
 * is settled once its price change is paid or refunded — or, for a decrease,
 * when no refund is owed because the money paid does not exceed the order's
 * new total (a COD deposit order: the decrease comes off the unpaid
 * remainder).
 */
export interface ModificationFacts {
  priceChange: number;
  hasPayment: boolean;
  hasRefund: boolean;
}

export function modificationSettled(
  modification: ModificationFacts,
  paid: number,
  orderTotal: number
): boolean {
  if (modification.priceChange === 0 || modification.hasPayment || modification.hasRefund) {
    return true;
  }

  return modification.priceChange < 0 && paid <= orderTotal;
}

/** Vendure's message keys, reused so the refusals read as before. */
export type ModificationExitRefusal =
  | "message.cannot-transition-no-additional-payments-needed"
  | "message.cannot-transition-without-modification-payment";

/** Why the order may not leave `Modifying` for `toState`, or undefined when it may. */
export function modificationExitRefusal(
  toState: string,
  modifications: ModificationFacts[],
  paid: number,
  orderTotal: number
): ModificationExitRefusal | undefined {
  const settled = modifications.map((modification) =>
    modificationSettled(modification, paid, orderTotal)
  );

  if (toState === "ArrangingAdditionalPayment") {
    if (paid < orderTotal) {
      return undefined;
    }

    if (settled.length > 0 && settled.every(Boolean)) {
      return "message.cannot-transition-no-additional-payments-needed";
    }

    return undefined;
  }

  if (settled.some((isSettled) => !isSettled)) {
    return "message.cannot-transition-without-modification-payment";
  }

  return undefined;
}
