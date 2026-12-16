/**
 * Vendure's `checkModificationPayments` rule, deposit-aware: a modification
 * is settled once its price change is paid or refunded — or, for a decrease,
 * when no refund is owed because the money paid does not exceed the order's
 * new total (a COD deposit order: the decrease comes off the unpaid
 * remainder). An unsettled increase never blocks the exits the deficit
 * travels through: the money is either already on the order (it covers the
 * new total) or the exit target is where it arrives later — the next
 * `ArrangingPayment` intent, the customer order page's deficit payment, or
 * the COD remainder collected at delivery.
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

/**
 * The exits an unsettled increase may take while `paid` stays below the
 * order's total: every one of them is a state the deficit's money reaches
 * later (the updated ArrangingPayment intent, the ArrangingAdditionalPayment
 * deficit payment, the COD remainder riding the `DepositPaid` state).
 */
const MONEY_ARRIVES_LATER: ReadonlySet<string> = new Set([
  "ArrangingPayment",
  "ArrangingAdditionalPayment",
  "DepositPaid",
]);

/** Why the unsettled modification may stay unsettled across this exit, or undefined when it blocks. */
function absorbed(
  modification: ModificationFacts,
  toState: string,
  paid: number,
  orderTotal: number
): boolean {
  if (modification.priceChange <= 0 || modification.hasPayment || modification.hasRefund) {
    return false;
  }

  if (paid >= orderTotal) {
    return true;
  }

  return paid < orderTotal && MONEY_ARRIVES_LATER.has(toState);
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
  orderTotal: number,
  skipAdditionalPayment = false
): ModificationExitRefusal | undefined {
  const settled = modifications.map((modification) =>
    modificationSettled(modification, paid, orderTotal)
  );

  if (toState === "ArrangingAdditionalPayment") {
    if (skipAdditionalPayment) {
      return "message.cannot-transition-no-additional-payments-needed";
    }

    if (paid < orderTotal) {
      return undefined;
    }

    if (settled.length > 0 && settled.every(Boolean)) {
      return "message.cannot-transition-no-additional-payments-needed";
    }

    return undefined;
  }

  const blocking = modifications.some(
    (modification, index) => !settled[index] && !absorbed(modification, toState, paid, orderTotal)
  );

  if (blocking) {
    return "message.cannot-transition-without-modification-payment";
  }

  return undefined;
}
