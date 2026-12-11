export interface BarionAddress {
  fullName: string;
  countryCode: string;
  city: string;
  street: string;
  street2?: string;
  zipCode: string;
}

export interface BarionPayer {
  emailAddress: string;
  fullName: string;
  phone?: string;
  shippingAddress?: BarionAddress;
}

export interface BarionItem {
  name: string;
  /** Required by Barion (ModelValidationError without it). */
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  total: number;
}

/**
 * One Immediate Payment/Start request for the order's full total, in the
 * Barion's own major-unit decimals (the request builder converts from the
 * stored minor units).
 */
export interface BarionStartPaymentRequest {
  orderCode: string;
  attempt: number;
  currencyCode: string;
  locale: string;
  total: number;
  payeeEmail: string;
  redirectUrl: string;
  callbackUrl: string;
  items: BarionItem[];
  payer: BarionPayer | null;
}

export interface BarionStartResult {
  paymentId: string;
  gatewayUrl: string;
  status: string;
}

export interface BarionPaymentTransaction {
  transactionId: string;
  /** Our own transaction id (`<order code>-<attempt>`); null on Barion's fee transactions. */
  posTransactionId: string | null;
  total: number;
  type: string | null;
  status: string | null;
}

export interface BarionPaymentState {
  status: BarionGatewayStatus;
  transactions: BarionPaymentTransaction[];
}

/** Full or partial refund amount against a Succeeded payment. */
export interface BarionRefundRequest {
  paymentId: string;
  totalMinorUnits: number;
  currencyCode: string;
}

/** Barion's own cumulative refunded total, read back from the payment state. */
export interface BarionRefundResult {
  refundedMinorUnits: number;
  confirmed: boolean;
}

export class BarionRefundAmountExceedsRemainingError extends Error {
  readonly name = "BarionRefundAmountExceedsRemainingError";

  constructor(
    readonly requestedMinorUnits: number,
    readonly remainingMinorUnits: number
  ) {
    super("The Barion refund amount exceeds the remaining refundable amount.");
  }
}

export type BarionOperation = "startPayment" | "getPaymentState" | "refundPayment";

/**
 * The gateway's verdict in our vocabulary: the raw Barion PaymentState values
 * (`Prepared`/`Started`/`Waiting`/`Authorized`/`Canceled`/`Succeeded`/`Expired`,
 * and anything new) stop at the client, which answers only these four.
 * `Pending` is every unresolved state — the payment is on the gateway and no
 * decision exists yet.
 */
export type BarionGatewayStatus = "Succeeded" | "Failed" | "Expired" | "Pending";

/** The client's own mapping: Barion's `Canceled` is our `Failed`, everything unresolved is `Pending`. */
export function barionGatewayStatus(rawStatus: string): BarionGatewayStatus {
  switch (rawStatus) {
    case "Succeeded":
      return "Succeeded";
    case "Failed":
    case "Canceled":
      return "Failed";
    case "Expired":
      return "Expired";
    default:
      return "Pending";
  }
}

/**
 * The gateway request id, unique per payment attempt: a retried payment after
 * a failure gets its own id, so Barion never folds two attempts into one.
 */
export function barionPaymentRequestId(orderCode: string, attempt: number): string {
  return `${orderCode}-${attempt}`;
}

export type BarionFailure =
  | { kind: "rejected"; errors: { code: string; description: string }[] }
  | { kind: "rateLimited" }
  | { kind: "unreachable"; reason: string };

export class BarionError extends Error {
  constructor(
    readonly operation: BarionOperation,
    readonly failure: BarionFailure
  ) {
    super(barionErrorMessage(operation, failure));
    this.name = "BarionError";
  }
}

function barionErrorMessage(operation: BarionError["operation"], failure: BarionFailure): string {
  if (failure.kind === "rejected") {
    const details = failure.errors.map((e) => `${e.code}: ${e.description}`).join("; ");
    return `Barion rejected ${operation} (${details})`;
  }

  if (failure.kind === "rateLimited") {
    return `Barion rate-limited ${operation} (HTTP 429; at most one query per payment per 5 seconds)`;
  }

  return `Barion did not answer ${operation} (${failure.reason})`;
}

/**
 * The gateway surface this slice uses: start an Immediate payment, query its
 * authoritative state (the callback is only a signal), refund a Succeeded
 * payment. The client paces its state queries to Barion's 429 rule (one
 * query per payment per 5 s) instead of failing on it.
 */
export interface BarionClient {
  startPayment(request: BarionStartPaymentRequest): Promise<BarionStartResult>;
  getPaymentState(paymentId: string): Promise<BarionPaymentState>;
  refundPayment(request: BarionRefundRequest): Promise<BarionRefundResult>;
}
