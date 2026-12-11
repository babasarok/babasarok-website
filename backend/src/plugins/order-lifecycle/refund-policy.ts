/**
 * The refund policy's pure decisions (ADR 0021 §7): refunds are
 * owner-authorized on the dashboard, the gate refuses only what Vendure
 * doesn't (the deposit after fulfillment started), and the order page's
 * block reads the same rule for the owner.
 */

/** The gate's one refusal: the deposit payment of an order in production. */
export const DEPOSIT_REFUND_BLOCKED_MESSAGE =
  "A gyártás már elindult, ezért a COD-előleg nem visszatéríthető: " +
  "az előlegszámla érvényes marad. Teljes visszatérítés csak a gyártás elindítása előtt adható.";

export interface RefundGatePayment {
  metadata: Record<string, unknown> | null | undefined;
}

/**
 * The refund of this payment is refused iff it carries the deposit role,
 * the owner already started making the product, and the order has not yet
 * settled in full (once settled/delivered, COD aligns with prepaid so the
 * owner may refund the deposit leg too, e.g. on a return).
 */
export function depositRefundRefused(
  payment: RefundGatePayment,
  fulfillmentStartedAt: Date | string | null | undefined,
  orderSettled = false
): boolean {
  if (orderSettled) {
    return false;
  }

  return payment.metadata?.role === "deposit" && fulfillmentStartedAt != null;
}

export type RefundPolicyStatus = "none" | "full" | "partial-only" | "deposit-protected";

export interface RefundPolicyInput {
  fulfillmentStarted: boolean;
  /** The order's settled payments carrying the deposit role. */
  settledDeposits: number;
  /** The order's settled payments without the deposit role (prepaid money or COD remainder). */
  settledNonDeposits: number;
  /** What is still refundable across the settled payments (Ft). */
  refundableTotal: number;
  /** Whether the order has already settled in full (PaymentSettled / Delivered / végszámla issued). */
  orderSettled?: boolean;
}

/**
 * What the owner may refund (why the gate lets or stops her): nothing to
 * refund, full refund (fulfillment not started), partial/full at owner's
 * discretion (prepaid or settled COD), or deposit-protected (started,
 * unsettled COD order holding only the deposit).
 */
export function refundPolicyStatus(input: RefundPolicyInput): RefundPolicyStatus {
  if (input.refundableTotal <= 0) {
    return "none";
  }

  if (!input.fulfillmentStarted) {
    return "full";
  }

  if (input.settledNonDeposits === 0 && !input.orderSettled) {
    return "deposit-protected";
  }

  return "partial-only";
}
