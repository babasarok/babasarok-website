import { describe, expect, it } from "vitest";
import { createBarionApiClient } from "./api-client";
import { BarionError } from "./barion-client";

const POS_KEY = "12345678-abcd-abcd-abcd-123456789012";

function clientFor(
  responses: { status: number; body: unknown }[],
  stateQueryIntervalMs = 0
): {
  client: ReturnType<typeof createBarionApiClient>;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];

  const doFetch = (async (url: string | URL, init?: RequestInit) => {
    const response = responses.shift();
    const headers = Object.fromEntries(Object.entries(init?.headers ?? {}));

    calls.push({
      url: String(url),
      body: typeof init?.body === "string" ? init.body : "",
      headers,
      at: Date.now(),
    });

    if (!response) {
      throw new Error("no scripted response left");
    }

    return Response.json(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  return {
    client: createBarionApiClient({
      mode: "live",
      posKey: POS_KEY,
      fetch: doFetch,
      stateQueryIntervalMs,
    }),
    calls,
  };
}

interface RecordedCall {
  url: string;
  body: string;
  headers: Record<string, string>;
  at: number;
}

const START_REQUEST = {
  orderCode: "ABCD1234",
  attempt: 1,
  currencyCode: "HUF",
  locale: "hu-HU",
  total: 26_500,
  payeeEmail: "bolt@babasarok.test",
  redirectUrl: "https://babasarok.net/payment/confirmation?orderCode=ABCD1234",
  callbackUrl: "https://api.babasarok.net/payments/barion/callback",
  items: [
    {
      name: "Párna",
      description: "Méret: 40x60",
      quantity: 2,
      unit: "db",
      unitPrice: 12_500,
      total: 25_000,
    },
  ],
  payer: null,
};

describe("createBarionApiClient", () => {
  it("starts the payment on the v2 endpoint and returns the gateway coordinates", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          PaymentId: "guid-1",
          GatewayUrl: "https://secure.barion.com/pay?t=guid-1",
          Status: "Started",
        },
      },
    ]);

    const started = await client.startPayment(START_REQUEST);

    expect(started).toEqual({
      paymentId: "guid-1",
      gatewayUrl: "https://secure.barion.com/pay?t=guid-1",
      status: "Started",
    });
    expect(calls[0].url).toBe("https://api.barion.com/v2/Payment/Start");

    const body = JSON.parse(calls[0].body) as Record<string, unknown>;

    expect(body).toMatchObject({
      POSKey: POS_KEY,
      PaymentType: "Immediate",
      GuestCheckOut: true,
      PaymentRequestId: "ABCD1234-1",
      Currency: "HUF",
      Locale: "hu-HU",
      Total: 26_500,
    });
    expect(body).not.toHaveProperty("PayerHint");
  });

  it("queries the v4 paymentstate with the x-pos-key header and answers the normalized verdict", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 26_500,
              TransactionType: "CardPayment",
            },
          ],
        },
      },
      { status: 200, body: { Status: "Canceled", Transactions: [] } },
    ]);

    expect(await client.getPaymentState("guid-1")).toEqual({
      status: "Succeeded",
      transactions: [
        {
          transactionId: "tx-1",
          posTransactionId: "ABCD1234-1",
          total: 26_500,
          type: "CardPayment",
          status: null,
        },
      ],
    });
    expect(await client.getPaymentState("guid-1")).toEqual({
      status: "Failed",
      transactions: [],
    });
    expect(calls[0].url).toBe("https://api.barion.com/v4/payment/guid-1/paymentstate");
    expect(calls[0].headers["x-pos-key"]).toBe(POS_KEY);
  });

  it("maps Barion's error list to a typed rejection", async () => {
    const { client } = clientFor([
      {
        status: 400,
        body: {
          Errors: [
            { ErrorCode: "NotExistingCurrency", Description: "The POS doesn't have an account." },
          ],
        },
      },
    ]);

    await expect(client.startPayment(START_REQUEST)).rejects.toMatchObject({
      name: "BarionError",
      failure: {
        kind: "rejected",
        errors: [{ code: "NotExistingCurrency", description: "The POS doesn't have an account." }],
      },
    });
  });

  it("maps HTTP 429 to the rate-limited failure", async () => {
    const { client } = clientFor([{ status: 429, body: {} }]);

    const error = await client.getPaymentState("guid-1").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BarionError);
    expect((error as BarionError).failure).toEqual({ kind: "rateLimited" });
  });

  it("paces two state queries of one payment at least the configured interval apart", async () => {
    const { client, calls } = clientFor(
      [
        { status: 200, body: { Status: "Succeeded", Transactions: [] } },
        { status: 200, body: { Status: "Succeeded", Transactions: [] } },
      ],
      120
    );

    await Promise.all([client.getPaymentState("guid-1"), client.getPaymentState("guid-1")]);

    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(100);
  });

  // The v4 paymentstate shape as the test gateway returned it (2026-12-02):
  // the card payment plus Barion's own fee transaction, typed by TransactionType.
  it("refunds the card transactions by AmountToRefund, never Barion's fee transaction", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 20_000,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-fee",
              POSTransactionId: null,
              Total: 216,
              TransactionType: "CardProcessingFee",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 6500,
              TransactionType: "CardPayment",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 20_000,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-fee",
              POSTransactionId: null,
              Total: 216,
              TransactionType: "CardProcessingFee",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 6500,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund",
              POSTransactionId: null,
              Total: 26_500,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const refunded = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 26_500,
      currencyCode: "HUF",
    });

    expect(calls[1].url).toBe("https://api.barion.com/v2/Payment/Refund");
    expect(calls[1].body).toBe(
      JSON.stringify({
        POSKey: POS_KEY,
        PaymentId: "guid-1",
        TransactionsToRefund: [
          { TransactionId: "tx-1", POSTransactionId: "ABCD1234-1", AmountToRefund: 20_000 },
          { TransactionId: "tx-2", POSTransactionId: "ABCD1234-2", AmountToRefund: 6500 },
        ],
      })
    );
    expect(refunded).toEqual({ refundedMinorUnits: 26_500, confirmed: true });
  });

  // Barion records each refund as its own RefundToBankCard transaction in the
  // state's list (the sandbox, 2026-12-05); the prior refunds read from there,
  // not from our ledger row.
  it("allocates successive EUR refunds against the transaction's remaining cents", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund-1",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund-1",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund-1",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-2",
              POSTransactionId: null,
              Total: 14.99,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund-1",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-2",
              POSTransactionId: null,
              Total: 14.99,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const first = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 500,
      currencyCode: "EUR",
    });
    const second = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 1499,
      currencyCode: "EUR",
    });
    const excess = await client
      .refundPayment({
        paymentId: "guid-1",
        totalMinorUnits: 1,
        currencyCode: "EUR",
      })
      .catch((failure: unknown) => failure);

    expect(JSON.parse(calls[1].body)).toMatchObject({
      TransactionsToRefund: [
        { TransactionId: "tx-1", POSTransactionId: "ABCD1234-1", AmountToRefund: 5 },
      ],
    });
    expect(JSON.parse(calls[4].body)).toMatchObject({
      TransactionsToRefund: [
        { TransactionId: "tx-1", POSTransactionId: "ABCD1234-1", AmountToRefund: 5 },
        { TransactionId: "tx-2", POSTransactionId: "ABCD1234-2", AmountToRefund: 9.99 },
      ],
    });
    expect(first).toEqual({ refundedMinorUnits: 500, confirmed: true });
    expect(second).toEqual({ refundedMinorUnits: 1999, confirmed: true });
    expect(excess).toMatchObject({
      name: "BarionRefundAmountExceedsRemainingError",
      remainingMinorUnits: 0,
    });
    expect(calls.filter((call) => call.url.endsWith("/v2/Payment/Refund"))).toHaveLength(2);
  });

  it("refuses an EUR refund above the remaining amount before posting another refund", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-eur",
              POSTransactionId: "ABCD1234-1",
              Total: 19.99,
              TransactionType: "CardPayment",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-eur",
              POSTransactionId: "ABCD1234-1",
              Total: 19.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-eur",
              POSTransactionId: "ABCD1234-1",
              Total: 19.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 500,
      currencyCode: "EUR",
    });
    const error = await client
      .refundPayment({
        paymentId: "guid-1",
        totalMinorUnits: 1500,
        currencyCode: "EUR",
      })
      .catch((failure: unknown) => failure);

    expect(error).toMatchObject({
      name: "BarionRefundAmountExceedsRemainingError",
      remainingMinorUnits: 1499,
    });
    expect(calls.filter((call) => call.url.endsWith("/v2/Payment/Refund"))).toHaveLength(1);
  });

  it("reads prior refunds from the state's RefundToBankCard transactions, not the caller's ledger", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 10,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-2",
              POSTransactionId: "ABCD1234-2",
              Total: 9.99,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund",
              POSTransactionId: null,
              Total: 5,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-2",
              POSTransactionId: null,
              Total: 4.99,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const refunded = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 499,
      currencyCode: "EUR",
    });

    const body = JSON.parse(calls[1].body) as { TransactionsToRefund: unknown[] };

    expect(body.TransactionsToRefund).toEqual([
      { TransactionId: "tx-1", POSTransactionId: "ABCD1234-1", AmountToRefund: 4.99 },
    ]);
    expect(refunded).toEqual({ refundedMinorUnits: 999, confirmed: true });
  });

  it("ignores a failed refund transaction when reading the refunded total", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 26_500,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund-failed",
              POSTransactionId: null,
              Total: 26_500,
              TransactionType: "RefundToBankCard",
              Status: "Failed",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 26_500,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund",
              POSTransactionId: null,
              Total: 26_500,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const refunded = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 26_500,
      currencyCode: "HUF",
    });

    const body = JSON.parse(calls[1].body) as { TransactionsToRefund: unknown[] };

    expect(body.TransactionsToRefund).toEqual([
      { TransactionId: "tx-1", POSTransactionId: "ABCD1234-1", AmountToRefund: 26_500 },
    ]);
    expect(refunded).toEqual({ refundedMinorUnits: 26_500, confirmed: true });
  });

  it("confirms wallet-funded (Balance) refunds recorded as TransactionType Refund", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-shop",
              POSTransactionId: "ABCD1234-1",
              Total: 15_000,
              TransactionType: "Shop",
              Status: "Succeeded",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-shop",
              POSTransactionId: "ABCD1234-1",
              Total: 15_000,
              TransactionType: "Shop",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-wallet",
              POSTransactionId: null,
              Total: 15_000,
              TransactionType: "Refund",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const refunded = await client.refundPayment({
      paymentId: "guid-wallet",
      totalMinorUnits: 15_000,
      currencyCode: "HUF",
    });

    expect(JSON.parse(calls[1].body)).toMatchObject({
      TransactionsToRefund: [
        { TransactionId: "tx-shop", POSTransactionId: "ABCD1234-1", AmountToRefund: 15_000 },
      ],
    });
    expect(refunded).toEqual({ refundedMinorUnits: 15_000, confirmed: true });
  });

  it("confirms bank-account refunds recorded as TransactionType RefundToBankAccount", async () => {
    const { client } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-bank",
              POSTransactionId: "ABCD1234-1",
              Total: 12_000,
              TransactionType: "BankTransferPayment",
              Status: "Succeeded",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-bank",
              POSTransactionId: "ABCD1234-1",
              Total: 12_000,
              TransactionType: "BankTransferPayment",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-bank",
              POSTransactionId: null,
              Total: 5000,
              TransactionType: "RefundToBankAccount",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const refunded = await client.refundPayment({
      paymentId: "guid-bank",
      totalMinorUnits: 5000,
      currencyCode: "HUF",
    });

    expect(refunded).toEqual({ refundedMinorUnits: 5000, confirmed: true });
  });

  it("subtracts StornoUnSuccessful refund reversals from the refunded total", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 20_000,
              TransactionType: "CardPayment",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-1",
              POSTransactionId: null,
              Total: 10_000,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-storno-1",
              POSTransactionId: null,
              Total: 10_000,
              TransactionType: "StornoUnSuccessfulRefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-2",
              POSTransactionId: null,
              Total: 6000,
              TransactionType: "RefundToBankAccount",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-storno-2",
              POSTransactionId: null,
              Total: 6000,
              TransactionType: "StornoUnSuccessfulRefundToBankAccount",
              Status: "Succeeded",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 20_000,
              TransactionType: "CardPayment",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-1",
              POSTransactionId: null,
              Total: 10_000,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-storno-1",
              POSTransactionId: null,
              Total: 10_000,
              TransactionType: "StornoUnSuccessfulRefundToBankCard",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-2",
              POSTransactionId: null,
              Total: 6000,
              TransactionType: "RefundToBankAccount",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-storno-2",
              POSTransactionId: null,
              Total: 6000,
              TransactionType: "StornoUnSuccessfulRefundToBankAccount",
              Status: "Succeeded",
            },
            {
              TransactionId: "tx-refund-3",
              POSTransactionId: null,
              Total: 20_000,
              TransactionType: "RefundToBankCard",
              Status: "Succeeded",
            },
          ],
        },
      },
    ]);

    const refunded = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 20_000,
      currencyCode: "HUF",
    });

    expect(JSON.parse(calls[1].body)).toMatchObject({
      TransactionsToRefund: [
        { TransactionId: "tx-1", POSTransactionId: "ABCD1234-1", AmountToRefund: 20_000 },
      ],
    });
    expect(refunded).toEqual({ refundedMinorUnits: 20_000, confirmed: true });
  });

  it("returns unconfirmed instead of throwing when the post-refund state does not show the refund", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 26_500,
              TransactionType: "CardPayment",
            },
          ],
        },
      },
      { status: 200, body: {} },
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 26_500,
              TransactionType: "CardPayment",
            },
          ],
        },
      },
    ]);

    const result = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 26_500,
      currencyCode: "HUF",
    });

    expect(result).toEqual({ refundedMinorUnits: 0, confirmed: false });
    expect(calls.filter((call) => call.url.endsWith("/v2/Payment/Refund"))).toHaveLength(1);
  });

  it("returns unconfirmed instead of throwing when the confirmation state query fails after POST", async () => {
    const { client, calls } = clientFor([
      {
        status: 200,
        body: {
          Status: "Succeeded",
          Transactions: [
            {
              TransactionId: "tx-1",
              POSTransactionId: "ABCD1234-1",
              Total: 26_500,
              TransactionType: "CardPayment",
            },
            {
              TransactionId: "tx-refund-prev",
              POSTransactionId: null,
              Total: 5000,
              TransactionType: "Refund",
              Status: "Succeeded",
            },
          ],
        },
      },
      { status: 200, body: {} },
      { status: 500, body: {} },
    ]);

    const result = await client.refundPayment({
      paymentId: "guid-1",
      totalMinorUnits: 10_000,
      currencyCode: "HUF",
    });

    expect(result).toEqual({ refundedMinorUnits: 5000, confirmed: false });
    expect(calls.filter((call) => call.url.endsWith("/v2/Payment/Refund"))).toHaveLength(1);
  });
});
