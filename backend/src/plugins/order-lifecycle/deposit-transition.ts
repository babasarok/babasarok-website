/**
 * Why an order may not enter `DepositPaid` from `ArrangingPayment`, or
 * undefined when it may (ADR 0021 §4): the state exists only for the
 * deposit arrangement, and it becomes available once the deposit itself
 * is settled.
 */
import type { PaymentArrangement } from "../../shared/arrangement";

export function depositTransitionRefusal(
  arrangement: PaymentArrangement,
  settledTotal: number
): string | undefined {
  if (arrangement.kind !== "deposit") {
    return "A rendelés szállítási módja nem jár előleggel — az Előleg befizetve állapot nem alkalmazható.";
  }

  if (settledTotal < arrangement.deposit) {
    return "Az előleg még nincs rögzítve — az Előleg befizetve állapotba csak az előleg kifizetése után léphet a rendelés.";
  }

  return undefined;
}
