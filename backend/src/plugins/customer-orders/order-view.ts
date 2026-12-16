import type { PaymentArrangement } from "../../shared/arrangement";

/** A payment action the order page renders, with the amount it settles. */
export interface PaymentOptionView {
  method: "barion" | "bank-transfer";
  amount: number;
}

export interface PaymentOptionsInput {
  state: string;
  arrangement: PaymentArrangement;
  outstanding: number;
  barionOffered: boolean;
  bankTransferOffered: boolean;
}

/**
 * The server's authority on what the buyer can still pay (docs/specs/
 * customer-order-page.md): the checkout's two methods while the order owes
 * money, nothing once covered or on a COD order (the courier collects).
 */
export function paymentOptionsFor(input: PaymentOptionsInput): PaymentOptionView[] {
  if (input.state === "DepositPaid") {
    return [];
  }

  if (input.outstanding <= 0) {
    return [];
  }

  if (input.state === "ArrangingPayment") {
    const amount =
      input.arrangement.kind === "deposit"
        ? Math.min(input.arrangement.deposit, input.outstanding)
        : input.outstanding;

    return offered(input, amount);
  }

  if (input.state === "ArrangingAdditionalPayment") {
    return offered(input, input.outstanding);
  }

  return [];
}

/** The line's configuration as one human-readable line, null without one. */
export function oneLineSummary(detailText: string | null): string | null {
  if (detailText === null || detailText === "") {
    return null;
  }

  const flattened = detailText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(", ");

  return flattened === "" ? null : flattened;
}

function offered(input: PaymentOptionsInput, amount: number): PaymentOptionView[] {
  const options: PaymentOptionView[] = [];

  if (input.barionOffered) {
    options.push({ method: "barion", amount });
  }

  if (input.bankTransferOffered) {
    options.push({ method: "bank-transfer", amount });
  }

  return options;
}
