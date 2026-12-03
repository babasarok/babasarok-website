import type { PaymentProcess } from "@vendure/core";

/**
 * Closes Vendure's `Settled → Cancelled`: cancelling a settled payment moves
 * no money (no handler of ours cancels at the gateway), yet the order reads
 * unpaid and its money becomes unrefundable. Settled money goes back only
 * through a refund.
 */
export const settledPaymentProcess: PaymentProcess<never> = {
  transitions: {
    Settled: { to: [], mergeStrategy: "replace" },
  },
};
