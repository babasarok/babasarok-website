import {
  BarionError,
  barionGatewayStatus,
  barionPaymentRequestId,
  type BarionClient,
  type BarionPaymentState,
  type BarionPaymentTransaction,
  type BarionRefundRequest,
  type BarionRefundResult,
  type BarionStartPaymentRequest,
  type BarionStartResult,
} from "./barion-client";

/** The started payment as the fake keeps it for assertions: with the derived request id. */
export interface BarionStartedPayment extends BarionStartPaymentRequest {
  paymentRequestId: string;
}

/**
 * The fake's seam: production state changes arrive from Barion's callback +
 * a PaymentState re-query; tests drive them directly. `setStatus` takes the
 * raw Barion vocabulary and normalizes it the way the real client does.
 */
export class FakeBarionClient implements BarionClient {
  private readonly payments = new Map<string, BarionStartedPayment>();
  private readonly states = new Map<string, BarionPaymentState>();
  private readonly refunds: BarionRefundRequest[] = [];
  private readonly refunded = new Map<string, number>();
  private nextIndex = 0;
  private refuseNext = false;

  constructor(private readonly gatewayBase = "https://secure.test.barion.com") {}

  /** The next start is refused the way Barion refuses an invalid or unserviceable request. */
  refuseNextStart(): void {
    this.refuseNext = true;
  }

  get refundRequests(): readonly BarionRefundRequest[] {
    return [...this.refunds];
  }

  requestsFor(paymentRequestIdPrefix: string): BarionStartedPayment[] {
    return [...this.payments.values()].filter((request) =>
      request.paymentRequestId.startsWith(paymentRequestIdPrefix)
    );
  }

  setStatus(
    paymentId: string,
    status: string,
    transactions: BarionPaymentTransaction[] = []
  ): void {
    this.states.set(paymentId, { status: barionGatewayStatus(status), transactions });
  }

  async startPayment(request: BarionStartPaymentRequest): Promise<BarionStartResult> {
    const invalid = request.items.find(
      (item) => item.name.trim() === "" || item.description.trim() === ""
    );

    // Barion's own validation (seen live): every item needs a Name and a Description.
    if (invalid || this.refuseNext) {
      this.refuseNext = false;
      throw new BarionError("startPayment", {
        kind: "rejected",
        errors: [
          { code: "ModelValidationError", description: "The Description field is required." },
        ],
      });
    }

    const paymentId = `fake-payment-${this.nextIndex++}`;

    this.payments.set(paymentId, {
      ...request,
      paymentRequestId: barionPaymentRequestId(request.orderCode, request.attempt),
    });
    this.states.set(paymentId, { status: "Pending", transactions: [] });

    return {
      paymentId,
      gatewayUrl: `${this.gatewayBase}/Gateway/Payment?t=${paymentId}`,
      status: "Started",
    };
  }

  async getPaymentState(paymentId: string): Promise<BarionPaymentState> {
    const state = this.states.get(paymentId);

    if (!state) {
      throw new BarionError("getPaymentState", {
        kind: "rejected",
        errors: [{ code: "PaymentNotFound", description: "Payment does not exist." }],
      });
    }

    return state;
  }

  async refundPayment(request: BarionRefundRequest): Promise<BarionRefundResult> {
    const state = this.states.get(request.paymentId);

    if (!state || state.status !== "Succeeded") {
      throw new BarionError("refundPayment", {
        kind: "rejected",
        errors: [
          {
            code: "PaymentStatusNotValid",
            description: "Only Succeeded payments can be refunded.",
          },
        ],
      });
    }

    this.refunds.push(request);

    const refundedMinorUnits =
      (this.refunded.get(request.paymentId) ?? 0) + request.totalMinorUnits;
    this.refunded.set(request.paymentId, refundedMinorUnits);

    return { refundedMinorUnits, confirmed: true };
  }
}
