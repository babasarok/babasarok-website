/**
 * Seam: the `barion` payment method inside Vendure's payment flow (ADR 0021
 * slice 1, full prepay) against the in-process fake Barion. The placed order
 * starts a Barion intent on the shop API, the callback controller enqueues the
 * re-query job, and a Succeeded state records the payment through the admin
 * handler path — Payment with role "full" and transactionId = paymentId, order
 * PaymentSettled. A Failed state records nothing. The status poll answers only
 * to the session that created the intent.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { env } from "../dist/env";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { orderSessionCookieValue } from "../dist/plugins/customer-orders/order-access";
import { paymentLinkToken } from "../src/plugins/barion/payment-link";
import { decodeRefusal } from "../src/shared/refusal";
import { seedCatalog } from "./fixtures";
import {
  emailsFor,
  emailText,
  forintText,
  run,
  startServer,
  waitForIssued,
  type IntegrationServer,
} from "./harness";
import {
  INTENT_QUERY,
  paymentsOf,
  placedCodOrder,
  placedOrder,
  postCallback,
  startIntent,
  statusFor,
  waitFor,
} from "./barion-flow";
import { kendo, parna, szalag } from "./lines";
import {
  activeOrder,
  addLine,
  chooseShipping,
  newShopper,
  OWNER_ACCOUNT,
  BUYER,
  setAddress,
  setChannelBankAccount,
  setCustomer,
  setOrderNotes,
  settledLineSummaries,
  transitionTo,
} from "./shop";

let server: IntegrationServer;
let barion: FakeBarionClient;

const PENDING_QUERY = `query { barionPendingOrder { code state totalQuantity } }`;

const PendingSchema = z.object({
  barionPendingOrder: z
    .object({
      code: z.string(),
      state: z.string(),
      totalQuantity: z.number(),
    })
    .nullable(),
});

const DEPOSIT_MUTATION = `mutation($orderId: ID!, $transactionId: String) {
  recordDepositPayment(orderId: $orderId, transactionId: $transactionId) { id state }
}`;

const LifecycleSchema = z.object({
  recordDepositPayment: z.object({ id: z.string(), state: z.string() }).optional().nullable(),
});

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);

  const client: unknown = server.app.get(BARION_CLIENT);

  if (!(client instanceof FakeBarionClient)) {
    throw new TypeError("the integration suite must run against the in-process fake Barion");
  }

  barion = client;
});

afterAll(async () => {
  await server.stop();
});

describe("Barion full-prepay", () => {
  it("refuses the intent for an active order and a foreign code, with a coded refusal", async () => {
    const shopper = newShopper(server);
    await addLine(shopper, szalag(150));

    const active = await activeOrder(shopper);
    const onActive = await run(
      shopper.client,
      INTENT_QUERY,
      { orderCode: active.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(onActive).toBeInstanceOf(Error);
    expect(decodeRefusal((onActive as Error).message)?.code).toBe("BARION_ORDER_STATE");

    const foreign = await run(
      shopper.client,
      INTENT_QUERY,
      { orderCode: "NOSUCHORDER" },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(foreign).toBeInstanceOf(Error);
    expect(decodeRefusal((foreign as Error).message)?.code).toBe("BARION_ORDER_STATE");
  });

  it("starts the gateway payment for the full total and returns the gateway URL", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    expect(intent.paymentId).toBeTruthy();
    expect(intent.gatewayUrl).toMatch(/^https:\/\/secure/);

    const started = barion.requestsFor(order.code).at(-1);

    expect(started).toMatchObject({
      paymentRequestId: `${order.code}-1`,
      currencyCode: "HUF",
      locale: "hu-HU",
      total: order.totalWithTax,
    });
    // The gateway requires a non-empty Name, Unit and ItemTotal on every item
    // (the sandbox rejected the first integration with exactly these).
    expect(started?.items.length).toBeGreaterThan(0);
    for (const item of started?.items ?? []) {
      expect(item.name.trim().length).toBeGreaterThan(0);
      expect(item.unit.trim().length).toBeGreaterThan(0);
      expect(item.total).toBeGreaterThan(0);
    }
    expect(started?.callbackUrl).toContain("/payments/barion/callback");
    expect(started?.redirectUrl).toContain(`/hu/orders/${order.code}`);

    const status = await statusFor(shopper, order.code);

    expect(status).toEqual({
      paymentId: intent.paymentId,
      status: "Processing",
      currencyCode: "HUF",
    });
  });

  it("records the payment on a Succeeded callback and settles the order", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Succeeded", [
      {
        transactionId: "tx-1",
        posTransactionId: "pos-tx-1",
        total: order.totalWithTax,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);

    const ack = await postCallback(intent.paymentId);

    expect(ack.status).toBe(200);

    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    const settled = await paymentsOf(server, order.code);

    expect(settled.state).toBe("PaymentSettled");
    expect(settled.payments).toEqual([
      {
        method: "barion",
        amount: order.totalWithTax,
        state: "Settled",
        transactionId: intent.paymentId,
        metadata: {
          role: "full",
          barionPaymentId: intent.paymentId,
          amount: order.totalWithTax,
          currencyCode: "HUF",
          barionStatus: "Succeeded",
        },
      },
    ]);

    expect(await statusFor(shopper, order.code)).toEqual({
      paymentId: intent.paymentId,
      status: "Succeeded",
      currencyCode: "HUF",
    });
  });

  it("never records twice: a repeated Succeeded callback is a no-op", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Succeeded");
    await postCallback(intent.paymentId);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    await postCallback(intent.paymentId);
    await postCallback(intent.paymentId);

    expect((await paymentsOf(server, order.code)).payments).toHaveLength(1);
  });

  it("records nothing on a Failed callback and the status poll reports Failed", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Failed");

    const ack = await postCallback(intent.paymentId);

    expect(ack.status).toBe(200);

    await waitFor(
      server,
      order.code,
      async () => (await statusFor(shopper, order.code)).status === "Failed"
    );

    const declined = await paymentsOf(server, order.code);

    expect(declined.state).toBe("ArrangingPayment");
    expect(declined.payments).toEqual([]);
  });

  it("answers the status poll with no paymentId for another session's order code", async () => {
    const { shopper, order } = await placedOrder(server);

    await startIntent(shopper, order.code);

    const foreign = newShopper(server);

    expect(await statusFor(foreign, order.code)).toEqual({
      paymentId: null,
      status: "Processing",
      currencyCode: null,
    });
  });

  it("answers an unknown callback id with 200 and no job", async () => {
    const unknownId = "00000000-0000-0000-0000-000000000000";
    const ack = await postCallback(unknownId);

    expect(ack.status).toBe(200);

    const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });

    try {
      const result = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM job_record
         WHERE "queueName" = 'barion-callback' AND (data::jsonb)->>'paymentId' = $1`,
        [unknownId]
      );

      expect(result.rows.at(0)?.n).toBe(0);
    } finally {
      await pool.end();
    }
  });

  it("lets the buyer's own session retry after Barion refused the first start", async () => {
    const { shopper, order } = await placedOrder(server);

    barion.refuseNextStart();

    const refused = await startIntent(shopper, order.code).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);
    expect(decodeRefusal((refused as Error).message)?.code).toBe("BARION_INTENT_FAILED");

    // The confirmation page's arrival resolves the basket, evicting the pointer.
    await expect(activeOrder(shopper)).rejects.toThrow();

    const retried = await startIntent(shopper, order.code);

    expect(retried.paymentId).toMatch(/^fake-payment-/);
  });

  it("retries by code after Vendure evicted the session pointer, and refuses a foreign session", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Failed");
    await postCallback(intent.paymentId);
    await waitFor(
      server,
      order.code,
      async () => (await statusFor(shopper, order.code)).status === "Failed"
    );

    // The first activeOrder resolution after placement evicts the session's
    // pointer (core's "regular process was interrupted" cleanup): exactly the
    // state a buyer is in when they come back from the gateway.
    await expect(activeOrder(shopper)).rejects.toThrow();

    const retried = await startIntent(shopper, order.code);

    expect(retried.paymentId).not.toBe(intent.paymentId);

    const foreign = await run(
      newShopper(server).client,
      INTENT_QUERY,
      { orderCode: order.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(foreign).toBeInstanceOf(Error);
    expect(decodeRefusal((foreign as Error).message)?.code).toBe("BARION_ORDER_STATE");
  });

  it("renders the failed payment's order as the session's pending basket until it settles", async () => {
    const { shopper, order } = await placedOrder(server);

    // Before any intent there is nothing pending.
    const before = await run(shopper.client, PENDING_QUERY, {}, PendingSchema);

    expect(before.barionPendingOrder).toBeNull();

    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Failed");
    await postCallback(intent.paymentId);
    await waitFor(
      server,
      order.code,
      async () => (await statusFor(shopper, order.code)).status === "Failed"
    );

    const pending = await run(shopper.client, PENDING_QUERY, {}, PendingSchema);

    expect(pending.barionPendingOrder).toMatchObject({
      code: order.code,
      totalQuantity: order.totalQuantity,
    });

    // Settled: the order leaves the basket for good.
    const retried = await startIntent(shopper, order.code);
    barion.setStatus(retried.paymentId, "Succeeded", [
      {
        transactionId: "tx-2",
        posTransactionId: "pos-tx-2",
        total: order.totalWithTax,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);
    await postCallback(retried.paymentId);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    const settled = await run(shopper.client, PENDING_QUERY, {}, PendingSchema);

    expect(settled.barionPendingOrder).toBeNull();
  });

  it("switches the pending order to bank transfer: the Barion track closes and the pending basket ends", async () => {
    const { shopper, order } = await placedOrder(server);

    // An abandoned Processing intent: the buyer closed the gateway page.
    await startIntent(shopper, order.code);

    const SWITCH_MUTATION = `mutation($orderCode: String!) { switchPendingOrderToBankTransfer(orderCode: $orderCode) }`;

    const foreign = await run(
      newShopper(server).client,
      SWITCH_MUTATION,
      { orderCode: order.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(foreign).toBeInstanceOf(Error);
    expect(decodeRefusal((foreign as Error).message)?.code).toBe("BARION_ORDER_STATE");

    const switched = await run(
      shopper.client,
      SWITCH_MUTATION,
      { orderCode: order.code },
      z.object({ switchPendingOrderToBankTransfer: z.string() })
    );

    expect(switched.switchPendingOrderToBankTransfer).toBe(order.code);

    // The pending basket is gone, and it stays gone across a reload (the
    // store's fallback re-queries exactly this).
    const pending = await run(shopper.client, PENDING_QUERY, {}, PendingSchema);

    expect(pending.barionPendingOrder).toBeNull();

    // The confirmation page reports the closed track, and a Barion retry is
    // refused: the díjbekérő path replaced the gateway payment.
    const status = await statusFor(shopper, order.code);

    expect(status.status).toBe("Switched");

    const retried = await run(
      shopper.client,
      INTENT_QUERY,
      { orderCode: order.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(retried).toBeInstanceOf(Error);
    expect(decodeRefusal((retried as Error).message)?.code).toBe("BARION_ORDER_STATE");
  });

  it("charges only the deposit on a deferred variant's gateway payment", async () => {
    const { shopper, order } = await placedCodOrder(server);

    expect(order.totalWithTax).toBeGreaterThan(6000);

    const intent = await startIntent(shopper, order.code);
    const started = barion.requestsFor(order.code).at(-1);

    // The gateway shows the single bare deposit line — no itemized order
    // context on a page whose cardinal rule is what-you-see-is-what-you-pay.
    expect(started?.total).toBe(6000);
    expect(started?.items).toHaveLength(1);
    expect(started?.items[0]?.name).toContain("Előleg");
    expect(started?.items[0]?.name).toContain(order.code);
    expect(started?.items[0]?.total).toBe(6000);
    expect(started?.items[0]?.description).toContain(order.code);

    const status = await statusFor(shopper, order.code);

    expect(status).toEqual({
      paymentId: intent.paymentId,
      status: "Processing",
      currencyCode: "HUF",
    });
  });

  it("records the deposit payment and moves the order to DepositPaid", async () => {
    const { shopper, order } = await placedCodOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Succeeded", [
      {
        transactionId: "tx-dep",
        posTransactionId: "pos-tx-dep",
        total: 6000,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);
    await postCallback(intent.paymentId);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "DepositPaid")
    );

    const current = await paymentsOf(server, order.code);

    expect(current.payments).toHaveLength(1);

    const payment = current.payments[0];

    expect(payment?.method).toBe("barion");
    expect(payment?.amount).toBe(6000);
    expect(payment?.state).toBe("Settled");
    expect(payment?.metadata["role"]).toBe("deposit");

    // The deposit-paid order is no longer the pending basket.
    const pending = await run(shopper.client, PENDING_QUERY, {}, PendingSchema);

    expect(pending.barionPendingOrder).toBeNull();
  });

  it("records the deposit from the dashboard and moves the order to DepositPaid", async () => {
    const { order } = await placedCodOrder(server);
    const current = await paymentsOf(server, order.code);

    const recorded = await run(
      server.admin,
      DEPOSIT_MUTATION,
      { orderId: current.id },
      LifecycleSchema
    );

    expect(recorded.recordDepositPayment?.state).toBe("DepositPaid");

    const after = await paymentsOf(server, order.code);

    expect(after.payments).toHaveLength(1);

    const payment = after.payments[0];

    expect(payment?.method).toBe("bank-transfer");
    expect(payment?.amount).toBe(6000);
    expect(payment?.state).toBe("Settled");
    expect(payment?.metadata["role"]).toBe("deposit");
    expect(payment?.transactionId).toBeNull();

    // A second recording is refused: the order already left ArrangingPayment.
    const repeated = await run(
      server.admin,
      DEPOSIT_MUTATION,
      { orderId: current.id },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(repeated).toBeInstanceOf(Error);
    expect((repeated as Error).message).toContain("ArrangingPayment");
  });

  it("refuses the deposit recording on a full-prepay order", async () => {
    const { order } = await placedOrder(server);
    const current = await paymentsOf(server, order.code);

    const refused = await run(
      server.admin,
      DEPOSIT_MUTATION,
      { orderId: current.id },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain("teljes előre fizetés");
  });
});

describe("The order page's order-scoped session cookie", () => {
  it("authorizes the gateway intent for the cookie's device, beside the emailed link's token", async () => {
    const { order } = await placedOrder(server);

    // The recovery flow rotates and emails the order's capability token.
    await run(
      server.newShopSession(),
      `mutation($email: String!, $orderCode: String!) {
        requestCustomerOrderLink(email: $email, orderCode: $orderCode)
      }`,
      { email: BUYER.emailAddress, orderCode: order.code },
      z.object({ requestCustomerOrderLink: z.boolean() })
    );

    const emails = await emailsFor(order.code, 3);
    const linkEmail = emails.find((email) => email.subject.startsWith("A rendelésed megnyitható"));

    expect(linkEmail).toBeDefined();

    const accessToken = /[?&]t(?:&#x3D;|=)([A-Za-z0-9_-]+)/.exec(linkEmail?.body ?? "")?.[1];

    expect(accessToken).toBeTruthy();

    // Another device holds only the order-scoped session cookie: the intent
    // is authorized by it, without the token argument.
    const device = newShopper(server);

    device.client.setHeader(
      "Cookie",
      `customer_order_session=${orderSessionCookieValue(
        process.env.TOKEN_SECRET ?? "",
        order.code,
        accessToken ?? ""
      )}`
    );

    const intent = await run(
      device.client,
      INTENT_QUERY,
      { orderCode: order.code },
      z.object({
        createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
      })
    );

    expect(intent.createBarionPaymentIntent.paymentId).toMatch(/^fake-payment-/);
  });

  it("authorizes nothing when the cookie is absent or minted from a stale token", async () => {
    const { order } = await placedOrder(server);

    await run(
      server.newShopSession(),
      `mutation($email: String!, $orderCode: String!) {
        requestCustomerOrderLink(email: $email, orderCode: $orderCode)
      }`,
      { email: BUYER.emailAddress, orderCode: order.code },
      z.object({ requestCustomerOrderLink: z.boolean() })
    );

    const emails = await emailsFor(order.code, 3);
    const accessToken = /[?&]t(?:&#x3D;|=)([A-Za-z0-9_-]+)/.exec(
      emails.find((email) => email.subject.startsWith("A rendelésed megnyitható"))?.body ?? ""
    )?.[1];

    expect(accessToken).toBeTruthy();

    // A fresh rotation invalidates a cookie minted from the older token.
    await run(
      server.newShopSession(),
      `mutation($email: String!, $orderCode: String!) {
        requestCustomerOrderLink(email: $email, orderCode: $orderCode)
      }`,
      { email: BUYER.emailAddress, orderCode: order.code },
      z.object({ requestCustomerOrderLink: z.boolean() })
    );

    const device = newShopper(server);

    device.client.setHeader(
      "Cookie",
      `customer_order_session=${orderSessionCookieValue(
        process.env.TOKEN_SECRET ?? "",
        order.code,
        accessToken ?? ""
      )}`
    );

    const stale = await run(
      device.client,
      INTENT_QUERY,
      { orderCode: order.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(stale).toBeInstanceOf(Error);
    expect(decodeRefusal((stale as Error).message)?.code).toBe("BARION_ORDER_STATE");
  });
});

const LINK_INTENT = `mutation($orderCode: String!, $token: String) {
  createBarionPaymentIntent(orderCode: $orderCode, token: $token) { paymentId gatewayUrl }
}`;

const LINK_STATUS = `query($code: String!, $token: String) {
  barionPaymentStatus(orderCode: $code, token: $token) { paymentId status currencyCode }
}`;

const LINK_SWITCH = `mutation($orderCode: String!, $token: String) {
  switchPendingOrderToBankTransfer(orderCode: $orderCode, token: $token)
}`;

const LinkIntentSchema = z.object({
  createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
});

const LinkStatusSchema = z.object({
  barionPaymentStatus: z.object({
    paymentId: z.string().nullable(),
    status: z.string(),
    currencyCode: z.string().nullable(),
  }),
});

function linkToken(orderCode: string): string {
  const secret = process.env.TOKEN_SECRET;

  if (secret === undefined) {
    throw new Error("the integration env must carry TOKEN_SECRET");
  }

  return paymentLinkToken(secret, orderCode);
}

describe("The emailed payment link", () => {
  it("lets another device read the status and pay again with the order's token", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Expired");
    await postCallback(intent.paymentId);
    await waitFor(
      server,
      order.code,
      async () => (await statusFor(shopper, order.code)).status === "Expired"
    );

    const device = newShopper(server);
    const token = linkToken(order.code);
    const status = await run(
      device.client,
      LINK_STATUS,
      { code: order.code, token },
      LinkStatusSchema
    );

    expect(status.barionPaymentStatus).toEqual({
      paymentId: intent.paymentId,
      status: "Expired",
      currencyCode: "HUF",
    });

    const retried = await run(
      device.client,
      LINK_INTENT,
      { orderCode: order.code, token },
      LinkIntentSchema
    );

    expect(retried.createBarionPaymentIntent.paymentId).not.toBe(intent.paymentId);
  });

  it("lets another device switch the order to bank transfer with the order's token", async () => {
    const { shopper, order } = await placedOrder(server);

    await startIntent(shopper, order.code);

    const device = newShopper(server);
    const token = linkToken(order.code);
    const switched = await run(
      device.client,
      LINK_SWITCH,
      { orderCode: order.code, token },
      z.object({ switchPendingOrderToBankTransfer: z.string() })
    );

    expect(switched.switchPendingOrderToBankTransfer).toBe(order.code);

    const status = await run(
      device.client,
      LINK_STATUS,
      { code: order.code, token },
      LinkStatusSchema
    );

    expect(status.barionPaymentStatus.status).toBe("Switched");
  });

  it("treats another order's token like a foreign session", async () => {
    const { shopper, order } = await placedOrder(server);

    await startIntent(shopper, order.code);

    const device = newShopper(server);
    const token = linkToken(`${order.code}-other`);

    const status = await run(
      device.client,
      LINK_STATUS,
      { code: order.code, token },
      LinkStatusSchema
    );

    expect(status.barionPaymentStatus).toEqual({
      paymentId: null,
      status: "Processing",
      currencyCode: null,
    });

    for (const mutation of [LINK_INTENT, LINK_SWITCH]) {
      const refused = await run(
        device.client,
        mutation,
        { orderCode: order.code, token },
        z.unknown()
      ).catch((e: unknown) => e);

      expect(refused).toBeInstanceOf(Error);
      expect(decodeRefusal((refused as Error).message)?.code).toBe("BARION_ORDER_STATE");
    }
  });
});

describe("A ready-made product's gateway payment", () => {
  it("starts with a described item although the line has no configuration", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, kendo());
    await setCustomer(shopper);
    await setAddress(shopper);
    await chooseShipping(shopper, "gls-elore-utalas");
    await setOrderNotes(shopper, { message: "", termsAccepted: true, paymentChoice: "barion" });

    const placed = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in placed)) {
      throw new Error(JSON.stringify(placed.refusal));
    }

    const order = placed.order;

    await startIntent(shopper, order.code);

    const items = barion.requestsFor(order.code).at(0)?.items ?? [];

    expect(items.at(0)?.description).toBe(`A(z) #${order.code} rendelés tétele`);
  });
});

describe("A set-discounted order's gateway payment", () => {
  it("charges the discounted total, its items summing to it", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, szalag(300));
    await addLine(shopper, kendo());
    await setCustomer(shopper);
    await setAddress(shopper);
    await chooseShipping(shopper, "gls-elore-utalas");
    await setOrderNotes(shopper, { message: "", termsAccepted: true, paymentChoice: "barion" });

    const placed = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in placed)) {
      throw new Error(JSON.stringify(placed.refusal));
    }

    const order = placed.order;

    // Sanity: the Olcsó szett discount applies (6 000 + 400 − 5 000 + 2 500).
    expect(order.totalWithTax).toBe(3900);

    await startIntent(shopper, order.code);

    const request = barion.requestsFor(order.code).at(0);
    const itemsTotal = (request?.items ?? []).reduce((sum, item) => sum + item.total, 0);

    expect(request?.total).toBe(order.totalWithTax);
    expect(itemsTotal).toBe(request?.total);
  });
});

describe("An English buyer's gateway payment", () => {
  it("returns the buyer to the English confirmation page", async () => {
    const shopper = newShopper(server, "en");

    await addLine(shopper, szalag(150));
    await setCustomer(shopper);
    await setAddress(shopper);
    await chooseShipping(shopper, "gls-elore-utalas");
    await setOrderNotes(shopper, { message: "", termsAccepted: true, paymentChoice: "barion" });

    const placed = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in placed)) {
      throw new Error(JSON.stringify(placed.refusal));
    }

    await startIntent(shopper, placed.order.code);

    const request = barion.requestsFor(placed.order.code).at(0);

    expect(request?.redirectUrl).toMatch(new RegExp(String.raw`/orders/${placed.order.code}$`));
  });

  it.each([
    { languageCode: "en", expected: "Szegély: Yes" },
    { languageCode: "hu", expected: "Szegély: Igen" },
  ])(
    "describes the configured line in the buyer's language ($languageCode)",
    async ({ languageCode, expected }) => {
      const shopper = newShopper(server, languageCode);

      await addLine(shopper, parna({ material: "int-pamut" }, { szegely: true }));
      await setCustomer(shopper);
      await setAddress(shopper);
      await chooseShipping(shopper, "gls-elore-utalas");
      await setOrderNotes(shopper, { message: "", termsAccepted: true, paymentChoice: "barion" });

      const placed = await transitionTo(shopper, "ArrangingPayment");

      if (!("order" in placed)) {
        throw new Error(JSON.stringify(placed.refusal));
      }

      // The owner's Hungarian configText has landed, so leaking it would show.
      await settledLineSummaries(server, placed.order.code);
      await startIntent(shopper, placed.order.code);

      const items = barion.requestsFor(placed.order.code).at(0)?.items ?? [];

      expect(items.at(0)?.description).toContain(expected);
    }
  );
});

describe("Cancelling a pending Barion order", () => {
  const CANCEL_PENDING = `mutation($orderCode: String!) { cancelPendingBarionOrder(orderCode: $orderCode) }`;
  const PENDING_ORDER = `query { barionPendingOrder { code } }`;

  it("cancels the buyer's unpaid pending order, clears the pending basket, and refuses strangers", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Failed");
    await postCallback(intent.paymentId);
    await waitFor(
      server,
      order.code,
      async () => (await statusFor(shopper, order.code)).status === "Failed"
    );

    const stranger = newShopper(server);
    const refused = await run(
      stranger.client,
      CANCEL_PENDING,
      { orderCode: order.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);

    const cancelled = await run(
      shopper.client,
      CANCEL_PENDING,
      { orderCode: order.code },
      z.object({ cancelPendingBarionOrder: z.boolean() })
    );

    expect(cancelled.cancelPendingBarionOrder).toBe(true);

    const pending = await run(
      shopper.client,
      PENDING_ORDER,
      {},
      z.object({ barionPendingOrder: z.object({ code: z.string() }).nullable() })
    );

    expect(pending.barionPendingOrder).toBeNull();
    expect((await paymentsOf(server, order.code)).state).toBe("Cancelled");
  });
});

describe("Barion money the order cannot take as-is", () => {
  const OWNER = "rendeles@babasarok.test";

  const SWITCH = `mutation($orderCode: String!) { switchPendingOrderToBankTransfer(orderCode: $orderCode) }`;

  const CANCEL = `mutation($id: ID!) {
    cancelOrder(input: { orderId: $id }) { __typename }
  }`;

  async function succeed(paymentId: string, amount: number): Promise<void> {
    barion.setStatus(paymentId, "Succeeded", [
      {
        transactionId: `tx-${paymentId}`,
        posTransactionId: `pos-${paymentId}`,
        total: amount,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);
    await postCallback(paymentId);
  }

  /** The owner's Barion alert for the order: confirmation + notification + the alert. */
  async function ownerAlert(code: string): Promise<string> {
    const emails = await emailsFor(code, 3);
    const alert = emails.find(
      (email) => email.recipient === OWNER && email.subject.includes("Barion")
    );

    expect(alert, "the owner's Barion alert email").toBeDefined();

    return emailText(alert?.body ?? "");
  }

  async function privateNotes(orderId: string): Promise<string[]> {
    const data = await run(
      server.admin,
      `query($id: ID!) { order(id: $id) { history { items { type isPublic data } } } }`,
      { id: orderId },
      z.object({
        order: z.object({
          history: z.object({
            items: z.array(
              z.object({
                type: z.string(),
                isPublic: z.boolean(),
                data: z.record(z.string(), z.unknown()),
              })
            ),
          }),
        }),
      })
    );

    return data.order.history.items
      .filter((item) => item.type === "ORDER_NOTE" && !item.isPublic)
      .map((item) => String(item.data.note));
  }

  it("alerts the owner when a second gateway attempt is paid after the order settled", async () => {
    const { shopper, order } = await placedOrder(server);
    const first = await startIntent(shopper, order.code);
    const second = await startIntent(shopper, order.code);

    await succeed(first.paymentId, order.totalWithTax);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );
    await succeed(second.paymentId, order.totalWithTax);

    const text = await ownerAlert(order.code);

    expect(text).toContain(second.paymentId);
    expect(text).toContain("térítsd vissza");

    const settled = await paymentsOf(server, order.code);

    expect(settled.payments).toHaveLength(1);
    expect((await privateNotes(settled.id)).some((note) => note.includes(second.paymentId))).toBe(
      true
    );
    // The row came to rest: the poll reports it, and the sweep no longer re-queries it.
    expect((await statusFor(shopper, order.code)).status).toBe("Succeeded");
  });

  it("records a card payment made after the switch to transfer, telling the owner the díjbekérő is not due", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    await run(
      shopper.client,
      SWITCH,
      { orderCode: order.code },
      z.object({ switchPendingOrderToBankTransfer: z.string() })
    );
    await succeed(intent.paymentId, order.totalWithTax);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    const text = await ownerAlert(order.code);

    expect(text).toContain(intent.paymentId);
    expect(text).toContain("díjbekérő");
  });

  it("alerts the owner when the order was cancelled before the payment arrived", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);
    const admin = await paymentsOf(server, order.code);

    await run(server.admin, CANCEL, { id: admin.id }, z.unknown());
    await succeed(intent.paymentId, order.totalWithTax);

    const text = await ownerAlert(order.code);

    expect(text).toContain(intent.paymentId);
    expect(text).toContain("Cancelled");
    expect((await paymentsOf(server, order.code)).payments).toHaveLength(0);
    expect((await statusFor(shopper, order.code)).status).toBe("Succeeded");
  });
});

describe("The switch to bank transfer", () => {
  const INSTRUCTIONS = `query($orderCode: String!, $token: String) {
    bankTransferInstructions(orderCode: $orderCode, token: $token) { accountNumber amount reference }
  }`;

  const InstructionsSchema = z.object({
    bankTransferInstructions: z
      .object({ accountNumber: z.string(), amount: z.number(), reference: z.string().nullable() })
      .nullable(),
  });

  beforeAll(async () => {
    await setChannelBankAccount(server, OWNER_ACCOUNT);
  });

  afterAll(async () => {
    await setChannelBankAccount(server, null);
  });

  it("emails the transfer details, and serves them to the emailed link's holder", async () => {
    const { shopper, order } = await placedOrder(server);

    await startIntent(shopper, order.code);

    const device = newShopper(server);
    const token = linkToken(order.code);

    await run(
      device.client,
      LINK_SWITCH,
      { orderCode: order.code, token },
      z.object({ switchPendingOrderToBankTransfer: z.string() })
    );

    const emails = await emailsFor(order.code, 3);
    const details = emails.find((email) => email.subject.startsWith("Utalási adatok"));
    const text = emailText(details?.body ?? "");

    expect(details?.subject).toBe(`Utalási adatok a rendelésedhez: ${order.code}`);
    expect(text).toContain(`Bankszámlaszám ${OWNER_ACCOUNT.transferAccountNumber}`);
    expect(text).toContain(`Összeg ${forintText(order.totalWithTax)}`);
    expect(text).toMatch(/Közlemény FAKE-2026-\d+/);
    expect(text).not.toContain("kiemeljük a díjbekérőt küldő e-mailben");
    expect(text).not.toContain(`Közlemény ${order.code}`);

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );
    const dijbekero = rows.find((row) => row.kind === "dijbekero");

    const served = await run(
      device.client,
      INSTRUCTIONS,
      { orderCode: order.code, token },
      InstructionsSchema
    );

    expect(served.bankTransferInstructions).toEqual({
      accountNumber: OWNER_ACCOUNT.transferAccountNumber,
      amount: order.totalWithTax,
      reference: dijbekero?.documentNumber,
    });

    const stranger = await run(
      newShopper(server).client,
      INSTRUCTIONS,
      { orderCode: order.code },
      InstructionsSchema
    );

    expect(stranger.bankTransferInstructions).toBeNull();
  });
});
