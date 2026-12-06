/**
 * Seam: the refund policy's gate (the admin `refundOrder` mutation vs. the
 * deposit role + the fulfillment-start flag) and the settled refund's
 * document follow-up (the `refund-document` job vs. the fake Számlázz
 * Agent), inside Vendure's refund flow (ADR 0021 §7).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Repository } from "typeorm";
import { TransactionalConnection } from "@vendure/core";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { FakeSzamlazzAgent } from "../dist/plugins/invoicing/fake-szamlazz-agent";
import { IssuedDocument } from "../dist/plugins/invoicing/issued-document.entity";
import { InvoicingService, SZAMLAZZ_AGENT } from "../dist/plugins/invoicing/invoicing.service";
import type { DocumentKind } from "../dist/plugins/invoicing/invoice-xml";
import "../src/order-state-process";
import { seedCatalog } from "./fixtures";
import { apiBaseUrl, run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";
import {
  addLine,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type Order as ShopOrder,
} from "./shop";

let server: IntegrationServer;
let barion: FakeBarionClient;
let agent: FakeSzamlazzAgent;
let invoicing: InvoicingService;
let documents: Repository<IssuedDocument>;

const INTENT_QUERY = `mutation($orderCode: String!) { createBarionPaymentIntent(orderCode: $orderCode) { paymentId gatewayUrl } }`;

const IntentSchema = z.object({
  createBarionPaymentIntent: z.object({ paymentId: z.string() }),
});

const DEPOSIT_MUTATION = `mutation($orderId: ID!) {
  recordDepositPayment(orderId: $orderId) { id state }
}`;

const STARTED_MUTATION = `mutation($orderId: ID!) {
  markFulfillmentStarted(orderId: $orderId) { id state }
}`;

const LifecycleSchema = z.object({
  recordDepositPayment: z.object({ id: z.string(), state: z.string() }).optional().nullable(),
  markFulfillmentStarted: z.object({ id: z.string(), state: z.string() }).optional().nullable(),
});

const ADMIN_ORDER_QUERY = `query($code: String!) {
  orders(options: { filter: { code: { eq: $code } } }) {
    items {
      id code state totalWithTax
      payments { id amount method state metadata }
      customFields { fulfillmentStartedAt }
    }
  }
}`;

const AdminOrderSchema = z.object({
  orders: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        state: z.string(),
        totalWithTax: z.number(),
        payments: z.array(
          z.object({
            id: z.string(),
            amount: z.number(),
            method: z.string(),
            state: z.string(),
            metadata: z.record(z.string(), z.unknown()),
          })
        ),
        customFields: z.object({ fulfillmentStartedAt: z.string().nullable() }),
      })
    ),
  }),
});

type AdminOrder = z.output<typeof AdminOrderSchema>["orders"]["items"][number];

async function adminOrder(code: string): Promise<AdminOrder> {
  const data = await run(server.admin, ADMIN_ORDER_QUERY, { code }, AdminOrderSchema);
  const order = data.orders.items.at(0);

  if (!order) {
    throw new Error(`No order with code ${code}.`);
  }

  return order;
}

const REFUND_MUTATION = `mutation($input: RefundOrderInput!) {
  refundOrder(input: $input) {
    __typename
    ... on Refund { id state total }
    ... on ErrorResult { errorCode message }
  }
}`;

const RefundResultSchema = z.object({
  refundOrder: z.union([
    z.object({
      __typename: z.literal("Refund"),
      id: z.string(),
      state: z.string(),
      total: z.number(),
    }),
    z.object({ __typename: z.string(), message: z.string().optional() }),
  ]),
});

type RefundResult = z.output<typeof RefundResultSchema>["refundOrder"];

async function refundOrder(paymentId: string, amount: number): Promise<RefundResult> {
  return (
    await run(server.admin, REFUND_MUTATION, { input: { paymentId, amount } }, RefundResultSchema)
  ).refundOrder;
}

const SETTLE_REFUND_MUTATION = `mutation($input: SettleRefundInput!) {
  settleRefund(input: $input) {
    __typename
    ... on Refund { id state }
    ... on ErrorResult { message }
  }
}`;

const SettleRefundResultSchema = z.object({
  settleRefund: z.union([
    z.object({ __typename: z.literal("Refund"), id: z.string(), state: z.string() }),
    z.object({ __typename: z.string(), message: z.string().optional() }),
  ]),
});

async function settleRefund(refundId: string): Promise<{ id: string; state: string }> {
  const result = (
    await run(
      server.admin,
      SETTLE_REFUND_MUTATION,
      { input: { id: refundId, transactionId: "bank-storno" } },
      SettleRefundResultSchema
    )
  ).settleRefund;

  if (!("state" in result)) {
    throw new Error(`A visszatérítés nem egyenlíthető ki: ${result.message ?? "ismeretlen hiba"}`);
  }

  return result;
}

async function settledRows(code: string, kind: DocumentKind): Promise<IssuedDocument[]> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const rows = await documents.find({ where: { orderCode: code, kind } });

    if (rows.length > 0) {
      return rows;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return [];
}

function invoiceRequests(code: string): { action: string; xml: string }[] {
  return agent.requests.filter((request) =>
    request.xml.includes(`<rendelesSzam>${code}</rendelesSzam>`)
  );
}

function stornoRequest(documentNumber: string): { action: string; xml: string } | undefined {
  return agent.requests.find(
    (request) =>
      request.action === "storno" &&
      request.xml.includes(`<szamlaszam>${documentNumber}</szamlaszam>`)
  );
}

async function placedOrder(
  shippingCode: string
): Promise<{ shopper: ReturnType<typeof newShopper>; order: ShopOrder }> {
  const shopper = newShopper(server);

  await addLine(shopper, szalag(150));
  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, shippingCode);
  await setOrderNotes(shopper, { message: "", termsAccepted: true });

  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

async function settleBarion(
  shopper: ReturnType<typeof newShopper>,
  order: ShopOrder,
  amount: number
): Promise<void> {
  const intent = await run(shopper.client, INTENT_QUERY, { orderCode: order.code }, IntentSchema);

  barion.setStatus(intent.createBarionPaymentIntent.paymentId, "Succeeded", [
    {
      transactionId: "tx-1",
      posTransactionId: "pos-tx-1",
      total: amount,
      type: "CardPayment",
      status: "Succeeded",
    },
  ]);

  await fetch(
    `${apiBaseUrl()}/payments/barion/callback?paymentId=${intent.createBarionPaymentIntent.paymentId}`,
    { method: "POST" }
  );

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await adminOrder(order.code)).state === "PaymentSettled") {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Order ${order.code} did not reach PaymentSettled in time.`);
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);

  const barionClient: unknown = server.app.get(BARION_CLIENT);

  if (!(barionClient instanceof FakeBarionClient)) {
    throw new TypeError("the integration suite must run against the in-process fake Barion");
  }

  barion = barionClient;

  const szamlazzAgent: unknown = server.app.get(SZAMLAZZ_AGENT);

  if (!(szamlazzAgent instanceof FakeSzamlazzAgent)) {
    throw new TypeError(
      "the integration suite must run against the in-process fake Számlázz Agent"
    );
  }

  agent = szamlazzAgent;
  invoicing = server.app.get(InvoicingService);
  documents = server.app.get(TransactionalConnection).rawConnection.getRepository(IssuedDocument);
});

afterAll(async () => {
  await server.stop();
});

describe("the fulfillment-start mark", () => {
  it("is refused on a cancelled order, which stays unmarked", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(
      server.admin,
      `mutation($orderId: ID!) { cancelOrder(input: { orderId: $orderId }) { __typename } }`,
      { orderId: placed.id },
      z.unknown()
    );

    const refused = await run(
      server.admin,
      STARTED_MUTATION,
      { orderId: placed.id },
      LifecycleSchema
    ).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain("törölve van");
    expect((await adminOrder(order.code)).customFields.fulfillmentStartedAt).toBeNull();
  });
});

describe("the refund-policy gate", () => {
  it("refuses the started order's deposit refund", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);
    await run(server.admin, STARTED_MUTATION, { orderId: placed.id }, LifecycleSchema);

    const started = await adminOrder(order.code);
    const paymentId = started.payments[0]?.id;

    expect(paymentId).toBeDefined();
    expect(started.customFields.fulfillmentStartedAt).not.toBeNull();

    const result = await refundOrder(paymentId ?? "", 6000).catch((e: unknown) => e);

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toContain("a COD-előleg nem visszatéríthető");
  });

  it("allows the fresh-fulfillment order's deposit refund (Pending for the owner's settle)", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

    const fresh = await adminOrder(order.code);
    const payment = fresh.payments[0];

    expect(payment?.metadata["role"]).toBe("deposit");
    expect(fresh.customFields.fulfillmentStartedAt).toBeNull();

    const result = await refundOrder(payment?.id ?? "", 6000);

    expect("__typename" in result && result.__typename).toBe("Refund");
    expect("state" in result && result.state).toBe("Pending");
  });
});

describe("the settled refund's document follow-up", () => {
  it("storno's the előlegszámla when the settled deposit refund covers it, once per refund", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

    const elolegRows = await settledRows(order.code, "elolegszamla");
    const eloleg = elolegRows.at(0);

    expect(eloleg?.documentNumber).toMatch(/^FAKE-2026-/);

    const fresh = await adminOrder(order.code);
    const refund = await refundOrder(fresh.payments[0]?.id ?? "", 6000);

    expect("id" in refund).toBe(true);

    const refundId = "id" in refund ? refund.id : "";
    const settled = await settleRefund(refundId);

    expect(settled.state).toBe("Settled");
    const stornoRows = await settledRows(order.code, "storno");
    const storno = stornoRows.at(0);

    expect(storno?.refundId).toBe(Number(refundId));
    expect(Number(storno?.amount)).toBe(-Number(eloleg?.amount));

    const request = stornoRequest(eloleg?.documentNumber ?? "");

    expect(request?.action).toBe("storno");
    expect(request?.xml).toContain(`<szamlaszam>${eloleg?.documentNumber}</szamlaszam>`);
    expect(request?.xml).toContain("<tipus>SS</tipus>");

    await invoicing.enqueueRefund({ orderCode: order.code, refundId: Number(refundId) });
    await new Promise((resolve) => setTimeout(resolve, 2000));

    expect(await settledRows(order.code, "storno")).toHaveLength(1);
    expect(
      agent.requests.filter(
        (entry) =>
          entry.action === "storno" &&
          entry.xml.includes(`<szamlaszam>${eloleg?.documentNumber}</szamlaszam>`)
      )
    ).toHaveLength(1);
  });

  it("issues the helyesbítő for a partial refund of the Barion settlement", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    await settleBarion(shopper, order, placed.totalWithTax);

    const settled = await adminOrder(order.code);
    const paymentId = settled.payments[0]?.id;

    expect(paymentId).toBeDefined();

    const szamlaRows = await settledRows(order.code, "szamla");
    const szamla = szamlaRows.at(0);

    expect(szamla?.documentNumber).toMatch(/^FAKE-2026-/);

    const refund = await refundOrder(paymentId ?? "", 5000);

    expect("state" in refund && refund.state).toBe("Settled");

    const rows = await settledRows(order.code, "helyesbito");
    const correction = rows.at(0);

    expect(correction?.refundId).toBe(Number("id" in refund ? refund.id : ""));
    expect(Number(correction?.amount)).toBe(-5000);

    const request = invoiceRequests(order.code).at(-1);

    expect(request?.xml).toContain("<helyesbitoszamla>true</helyesbitoszamla>");
    expect(request?.xml).toContain(
      `<helyesbitettSzamlaszam>${szamla?.documentNumber}</helyesbitettSzamlaszam>`
    );
    expect(request?.xml).toContain("<bruttoErtek>-5000</bruttoErtek>");
  });

  it("storno's the számla when the settled Barion refund covers the order", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    await settleBarion(shopper, order, placed.totalWithTax);

    const settled = await adminOrder(order.code);
    const paymentId = settled.payments[0]?.id;

    expect(paymentId).toBeDefined();

    const szamlaRows = await settledRows(order.code, "szamla");
    const szamla = szamlaRows.at(0);

    const refund = await refundOrder(paymentId ?? "", placed.totalWithTax);

    expect("state" in refund && refund.state).toBe("Settled");

    const rows = await settledRows(order.code, "storno");
    const storno = rows.at(0);

    expect(storno?.refundId).toBe(Number("id" in refund ? refund.id : ""));
    expect(Number(storno?.amount)).toBe(-Number(szamla?.amount));

    const request = stornoRequest(szamla?.documentNumber ?? "");

    expect(request?.xml).toContain(`<szamlaszam>${szamla?.documentNumber}</szamlaszam>`);
  });
});
