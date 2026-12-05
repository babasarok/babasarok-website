import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {
  BarionError,
  BarionRefundAmountExceedsRemainingError,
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
import { toMajorUnits, toMinorUnits } from "../../shared/currency";

export interface BarionApiClientOptions {
  mode: "test" | "live";
  posKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Barion answers one PaymentState query per payment per 5 s with 429; 0 disables the pacing (tests). */
  stateQueryIntervalMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_STATE_QUERY_INTERVAL_MS = 5_000;

const ErrorInfoSchema = z.object({
  errorCode: z.string(),
  description: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
});

const ErrorListSchema = z
  .array(ErrorInfoSchema)
  .nullish()
  .transform((list) =>
    (list ?? []).map((error) => ({ code: error.errorCode, description: error.description }))
  );

const StartResponseSchema = z.object({
  paymentId: z.string().min(1),
  gatewayUrl: z.string().min(1),
  status: z.string().min(1),
});

// Keys arrive decapitalized: POSTransactionId reads as pOSTransactionId.
const PaymentTransactionSchema = z
  .object({
    transactionId: z.string(),
    pOSTransactionId: z.string().nullish(),
    total: z.number(),
    transactionType: z.string().nullish(),
    status: z.string().nullish(),
  })
  .transform((transaction) => ({
    transactionId: transaction.transactionId,
    posTransactionId: transaction.pOSTransactionId ?? null,
    total: transaction.total,
    type: transaction.transactionType ?? null,
    status: transaction.status ?? null,
  }));

const PaymentStateResponseSchema = z.object({
  status: z.string().min(1),
  transactions: z
    .array(PaymentTransactionSchema)
    .nullish()
    .transform((list) => list ?? []),
});

const RefundResponseSchema = z.looseObject({});

export function barionApiBase(mode: "test" | "live"): string {
  return mode === "test" ? "https://api.test.barion.com" : "https://api.barion.com";
}

export function createBarionApiClient(options: BarionApiClientOptions): BarionClient {
  const baseUrl = barionApiBase(options.mode);
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const stateQueryIntervalMs = options.stateQueryIntervalMs ?? DEFAULT_STATE_QUERY_INTERVAL_MS;
  const stateQueries = new Map<string, { lastAt: number; chain: Promise<unknown> }>();

  function pacedStateQuery<R>(paymentId: string, query: () => Promise<R>): Promise<R> {
    const trail = stateQueries.get(paymentId) ?? { lastAt: 0, chain: Promise.resolve() };
    const next = trail.chain.then(async () => {
      const wait = trail.lastAt + stateQueryIntervalMs - Date.now();

      if (wait > 0) {
        await sleep(wait);
      }

      const result = await query();

      trail.lastAt = Date.now();

      return result;
    });

    trail.chain = next.then(
      () => undefined,
      () => undefined
    );
    stateQueries.set(paymentId, trail);

    return next;
  }

  async function call<S extends z.ZodType>(
    operation: BarionError["operation"],
    path: string,
    init: RequestInit,
    schema: S
  ): Promise<z.output<S>> {
    let response: Response;

    try {
      response = await doFetch(baseUrl + path, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new BarionError(operation, { kind: "unreachable", reason: errorText(error) });
    }

    if (response.status === 429) {
      throw new BarionError(operation, { kind: "rateLimited" });
    }

    let json: unknown;

    try {
      json = await response.json();
    } catch (error) {
      throw new BarionError(operation, { kind: "unreachable", reason: errorText(error) });
    }

    // Barion's responses are PascalCase; the schemas read camelCase.
    const normalized = decapitalizeKeys(json);

    if (!response.ok) {
      const parsed = ErrorListSchema.safeParse((normalized as { errors?: unknown }).errors);

      throw new BarionError(
        operation,
        parsed.success && parsed.data.length > 0
          ? { kind: "rejected", errors: parsed.data }
          : { kind: "unreachable", reason: `HTTP ${response.status}` }
      );
    }

    const parsed = schema.safeParse(normalized);

    if (!parsed.success) {
      throw new BarionError(operation, {
        kind: "unreachable",
        reason: `unexpected ${path} response: ${parsed.error.message}`,
      });
    }

    return parsed.data;
  }

  return {
    async startPayment(request: BarionStartPaymentRequest): Promise<BarionStartResult> {
      return call(
        "startPayment",
        "/v2/Payment/Start",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(startBody(request, options.posKey)),
        },
        StartResponseSchema
      );
    },

    async getPaymentState(paymentId: string): Promise<BarionPaymentState> {
      // v4 authenticates with a header, not a body POSKey; the path is the
      // payment's GUID. The pacing queue holds Barion's 429 rule.
      return pacedStateQuery(paymentId, async () => {
        const state = await call(
          "getPaymentState",
          `/v4/payment/${paymentId}/paymentstate`,
          {
            method: "GET",
            headers: { "x-pos-key": options.posKey },
          },
          PaymentStateResponseSchema
        );

        return { status: barionGatewayStatus(state.status), transactions: state.transactions };
      });
    },

    async refundPayment(request: BarionRefundRequest): Promise<BarionRefundResult> {
      const state = await this.getPaymentState(request.paymentId);
      const refundedBeforeMinorUnits = refundedTransactionsMinorUnits(
        state.transactions,
        request.currencyCode
      );
      const transactions = refundableTransactionsAllocation(
        state.transactions,
        refundedBeforeMinorUnits,
        request.currencyCode
      );
      const remainingMinorUnits = transactions.reduce(
        (sum, transaction) => sum + transaction.totalMinorUnits,
        0
      );

      if (request.totalMinorUnits > remainingMinorUnits) {
        throw new BarionRefundAmountExceedsRemainingError(
          request.totalMinorUnits,
          remainingMinorUnits
        );
      }

      const lines = allocateRefund(request.totalMinorUnits, transactions);

      await call(
        "refundPayment",
        "/v2/Payment/Refund",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            POSKey: options.posKey,
            PaymentId: request.paymentId,
            TransactionsToRefund: lines.map((line) => ({
              TransactionId: line.transactionId,
              POSTransactionId: line.posTransactionId,
              AmountToRefund: toMajorUnits(line.amountToRefundMinorUnits, request.currencyCode),
            })),
          }),
        },
        RefundResponseSchema
      );

      // The refund response is not the ledger: the money's verdict is the
      // fresh payment state, whose Succeeded refund transactions are Barion's
      // own cumulative refund record.
      const confirmed = await this.getPaymentState(request.paymentId);
      const confirmedRefundedMinorUnits = refundedTransactionsMinorUnits(
        confirmed.transactions,
        request.currencyCode
      );

      if (confirmedRefundedMinorUnits - refundedBeforeMinorUnits < request.totalMinorUnits) {
        throw new BarionError("refundPayment", {
          kind: "rejected",
          errors: [
            {
              code: "RefundNotConfirmed",
              description: "The payment state does not show the requested refund.",
            },
          ],
        });
      }

      return { refundedMinorUnits: confirmedRefundedMinorUnits };
    },
  };
}

interface WireStartRequest {
  POSKey: string;
  PaymentType: "Immediate";
  GuestCheckOut: true;
  FundingSources: ["Balance", "BankCard", "GooglePay", "ApplePay"];
  PaymentRequestId: string;
  Currency: string;
  Locale: string;
  Total: number;
  RedirectUrl: string;
  CallbackUrl: string;
  Transactions: [
    {
      POSTransactionId: string;
      Payee: string;
      Total: number;
      Items: {
        Name: string;
        Description: string;
        Quantity: number;
        Unit: string;
        UnitPrice: number;
        ItemTotal: number;
      }[];
    },
  ];
  PayerHint?: string;
  CardHolderNameHint?: string;
  PayerPhoneNumber?: string;
  ShippingAddress?: {
    FullName: string;
    Country: string;
    City: string;
    Street: string;
    Street2?: string;
    Zip: string;
  };
}

function startBody(request: BarionStartPaymentRequest, posKey: string): WireStartRequest {
  const paymentRequestId = barionPaymentRequestId(request.orderCode, request.attempt);
  const wire: WireStartRequest = {
    POSKey: posKey,
    PaymentType: "Immediate",
    GuestCheckOut: true,
    FundingSources: ["Balance", "BankCard", "GooglePay", "ApplePay"],
    PaymentRequestId: paymentRequestId,
    Currency: request.currencyCode,
    Locale: request.locale,
    Total: request.total,
    RedirectUrl: request.redirectUrl,
    CallbackUrl: request.callbackUrl,
    Transactions: [
      {
        POSTransactionId: paymentRequestId,
        Payee: request.payeeEmail,
        Total: request.total,
        Items: request.items.map((item) => ({
          Name: item.name,
          Description: item.description,
          Quantity: item.quantity,
          Unit: item.unit,
          UnitPrice: item.unitPrice,
          ItemTotal: item.total,
        })),
      },
    ],
  };

  if (!request.payer) {
    return wire;
  }

  return {
    ...wire,
    PayerHint: request.payer.emailAddress,
    CardHolderNameHint: request.payer.fullName.slice(0, 45),
    ...(request.payer.phone ? { PayerPhoneNumber: request.payer.phone } : {}),
    ...(request.payer.shippingAddress
      ? {
          ShippingAddress: {
            FullName: request.payer.shippingAddress.fullName,
            Country: request.payer.shippingAddress.countryCode,
            City: request.payer.shippingAddress.city,
            Street: request.payer.shippingAddress.street,
            ...(request.payer.shippingAddress.street2
              ? { Street2: request.payer.shippingAddress.street2 }
              : {}),
            Zip: request.payer.shippingAddress.zipCode,
          },
        }
      : {}),
  };
}

const REFUNDABLE_TYPES = new Set(["CardPayment", "Shop", "BankTransferPayment"]);

/** The transaction type Barion records each card refund as. */
const REFUND_TRANSACTION_TYPES = new Set(["RefundToBankCard"]);

/** Barion's own refund ledger: the total already refunded to the buyer, read
 * from the payment state's Succeeded refund transactions. */
function refundedTransactionsMinorUnits(
  transactions: BarionPaymentTransaction[],
  currencyCode: string
): number {
  return transactions.reduce((sum, transaction) => {
    if (transaction.type === null || !REFUND_TRANSACTION_TYPES.has(transaction.type)) {
      return sum;
    }

    if (transaction.status !== "Succeeded") {
      return sum;
    }

    return sum + toMinorUnits(transaction.total, currencyCode);
  }, 0);
}

/**
 * The refundable card transactions with the already-refunded total taken off
 * them in order: the state's refund transactions carry no back-reference, so
 * the cumulative refund reduces the card payments greedily.
 */
function refundableTransactionsAllocation(
  transactions: BarionPaymentTransaction[],
  refundedMinorUnits: number,
  currencyCode: string
): { transactionId: string; posTransactionId: string; totalMinorUnits: number }[] {
  let refunded = refundedMinorUnits;

  return refundableTransactions(transactions).map((transaction) => {
    const totalMinorUnits = toMinorUnits(transaction.total, currencyCode);
    const refundedOnTransaction = Math.min(refunded, totalMinorUnits);
    refunded -= refundedOnTransaction;

    return {
      transactionId: transaction.transactionId,
      posTransactionId: transaction.posTransactionId,
      totalMinorUnits: totalMinorUnits - refundedOnTransaction,
    };
  });
}

/** Barion refunds only these transaction types; its fee transactions are never refunded. */
function refundableTransactions(
  transactions: BarionPaymentTransaction[]
): (BarionPaymentTransaction & { posTransactionId: string })[] {
  return transactions.flatMap((transaction) => {
    if (transaction.type === null || !REFUNDABLE_TYPES.has(transaction.type)) {
      return [];
    }

    if (transaction.posTransactionId === null) {
      return [];
    }

    return [{ ...transaction, posTransactionId: transaction.posTransactionId }];
  });
}

/** Splits the refund amount across the payment's transactions (per-transaction refunds). */
function allocateRefund(
  totalMinorUnits: number,
  transactions: {
    transactionId: string;
    posTransactionId: string;
    totalMinorUnits: number;
  }[]
): { transactionId: string; posTransactionId: string; amountToRefundMinorUnits: number }[] {
  let remaining = totalMinorUnits;
  const lines: {
    transactionId: string;
    posTransactionId: string;
    amountToRefundMinorUnits: number;
  }[] = [];

  for (const transaction of transactions) {
    if (remaining <= 0) {
      break;
    }

    const amount = Math.min(remaining, transaction.totalMinorUnits);

    if (amount <= 0) {
      continue;
    }

    lines.push({
      transactionId: transaction.transactionId,
      posTransactionId: transaction.posTransactionId,
      amountToRefundMinorUnits: amount,
    });
    remaining -= amount;
  }

  return lines;
}

/** Barion's PascalCase keys read as camelCase after lowercasing the first letter. */
function decapitalizeKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(decapitalizeKeys);
  }

  if (value instanceof Object) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key.charAt(0).toLowerCase() + key.slice(1),
        decapitalizeKeys(entry),
      ])
    );
  }

  return value;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
