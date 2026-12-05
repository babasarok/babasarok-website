import { describe, expect, it } from "vitest";
import { FakeBarionClient } from "./fake-barion-client";

const REQUEST = {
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

describe("FakeBarionClient", () => {
  it("starts payments as Pending and hands out a gateway URL", async () => {
    const client = new FakeBarionClient();
    const started = await client.startPayment(REQUEST);

    expect(started.gatewayUrl).toMatch(/^https:\/\/secure/);
    expect((await client.getPaymentState(started.paymentId)).status).toBe("Pending");
  });

  it("keeps the request for assertions, with its derived request id", async () => {
    const client = new FakeBarionClient();

    await client.startPayment(REQUEST);

    expect(client.requestsFor("ABCD1234").at(0)).toMatchObject({
      paymentRequestId: "ABCD1234-1",
      total: 26_500,
    });
  });

  it("drives success and decline through the test seam, in the raw Barion vocabulary", async () => {
    const client = new FakeBarionClient();
    const started = await client.startPayment(REQUEST);

    client.setStatus(started.paymentId, "Succeeded", [
      {
        transactionId: "tx-1",
        posTransactionId: "ABCD1234-1",
        total: 26_500,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);
    expect(await client.getPaymentState(started.paymentId)).toMatchObject({ status: "Succeeded" });

    client.setStatus(started.paymentId, "Failed");
    expect(await client.getPaymentState(started.paymentId)).toMatchObject({ status: "Failed" });

    client.setStatus(started.paymentId, "Canceled");
    expect(await client.getPaymentState(started.paymentId)).toMatchObject({ status: "Failed" });

    client.setStatus(started.paymentId, "Started");
    expect(await client.getPaymentState(started.paymentId)).toMatchObject({ status: "Pending" });
  });

  it("refunds only Succeeded payments and records the requests", async () => {
    const client = new FakeBarionClient();
    const started = await client.startPayment(REQUEST);

    await expect(
      client.refundPayment({
        paymentId: started.paymentId,
        totalMinorUnits: 26_500,
        currencyCode: "HUF",
      })
    ).rejects.toMatchObject({
      failure: { kind: "rejected" },
    });

    client.setStatus(started.paymentId, "Succeeded");
    const first = await client.refundPayment({
      paymentId: started.paymentId,
      totalMinorUnits: 26_500,
      currencyCode: "HUF",
    });
    const second = await client.refundPayment({
      paymentId: started.paymentId,
      totalMinorUnits: 500,
      currencyCode: "HUF",
    });

    expect(first.refundedMinorUnits).toBe(26_500);
    expect(second.refundedMinorUnits).toBe(27_000);
    expect(client.refundRequests).toEqual([
      {
        paymentId: started.paymentId,
        totalMinorUnits: 26_500,
        currencyCode: "HUF",
      },
      {
        paymentId: started.paymentId,
        totalMinorUnits: 500,
        currencyCode: "HUF",
      },
    ]);
  });

  it("answers a rejected state for an unknown payment", async () => {
    const client = new FakeBarionClient();

    await expect(client.getPaymentState("nope")).rejects.toMatchObject({
      failure: { kind: "rejected" },
    });
  });
});
