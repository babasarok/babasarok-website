import { paymentArrangement, type ArrangementOrder } from "../../shared/arrangement";
import { BANK_TRANSFER_DEADLINE_DAYS } from "../../bank-transfer-handler";
import { deadlineIn } from "../invoicing/invoice-request";
import type { BankAccount } from "./bank-account";

/** Everything a buyer needs to pay the order by bank transfer. */
export interface TransferInstructions extends BankAccount {
  /** What is still to transfer, in the order's minor units. */
  amount: number;
  currencyCode: string;
  /**
   * The közlemény: the díjbekérő's number once issued — AutoKassza's strongest
   * key and what Számlázz.hu's own email instructs (docs/szamlazz-api.md
   * §6.4); null while it is not issued, when the buyer takes the number from
   * that email.
   */
  reference: string | null;
  /** The díjbekérő's payment deadline (ISO date). */
  deadline: string;
}

export interface TransferPayment {
  state: string;
  amount: number;
  refunds?: ReadonlyArray<{ state: string; total: number }>;
}

export interface TransferOrder extends ArrangementOrder {
  code: string;
  currencyCode: string;
  state?: string;
  payments: ReadonlyArray<TransferPayment>;
}

const FAILED_PAYMENT_STATES = new Set(["Error", "Declined", "Cancelled"]);

function settledRefundTotal(payment: TransferPayment): number {
  return (payment.refunds ?? [])
    .filter((refund) => refund.state === "Settled")
    .reduce((sum, refund) => sum + Math.abs(refund.total), 0);
}

/**
 * The arrangement's payable (the deposit, or the full total) less what the
 * order's payments already cover; null when nothing is left to transfer or
 * the owner has not entered her account. The deadline counts from the
 * díjbekérő's issue (or `now`, before it is issued), as the díjbekérő's own;
 * the reference is the díjbekérő's number, or null before it exists.
 */
export function transferInstructions(
  order: TransferOrder,
  account: BankAccount | null,
  deadlineFrom: Date,
  dijbekeroNumber: string | null
): TransferInstructions | null {
  if (account === null) {
    return null;
  }

  const arrangement = paymentArrangement(order);
  const payable =
    order.state !== "ArrangingAdditionalPayment" && arrangement.kind === "deposit"
      ? arrangement.deposit
      : order.totalWithTax;
  const paid = order.payments
    .filter((payment) => !FAILED_PAYMENT_STATES.has(payment.state))
    .reduce((sum, payment) => sum + payment.amount - settledRefundTotal(payment), 0);
  const amount = payable - paid;

  if (amount <= 0) {
    return null;
  }

  return {
    ...account,
    amount,
    currencyCode: order.currencyCode,
    reference: dijbekeroNumber,
    deadline: deadlineIn(BANK_TRANSFER_DEADLINE_DAYS, deadlineFrom),
  };
}
