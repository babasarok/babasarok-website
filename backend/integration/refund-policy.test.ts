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
import { transitionOrder } from "./gls-flow";
import { apiBaseUrl, run, startServer, type IntegrationServer } from "./harness";
import { parna, szalag } from "./lines";
import {
  addLine,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type LineSpec,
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

const LifecycleSchema = z.object({
  recordDepositPayment: z.object({ id: z.string(), state: z.string() }).optional().nullable(),
});

const ADMIN_ORDER_QUERY = `query($code: String!) {
  orders(options: { filter: { code: { eq: $code } } }) {
    items {
      id code state totalWithTax
      lines { id quantity }
      payments {
        id amount method state metadata
        refunds { id state total }
      }
      modifications { id priceChange refund { id } }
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
        lines: z.array(z.object({ id: z.string(), quantity: z.number() })),
        payments: z.array(
          z.object({
            id: z.string(),
            amount: z.number(),
            method: z.string(),
            state: z.string(),
            metadata: z.record(z.string(), z.unknown()),
            refunds: z.array(z.object({ id: z.string(), state: z.string(), total: z.number() })),
          })
        ),
        modifications: z.array(
          z.object({
            id: z.string(),
            priceChange: z.number(),
            refund: z.object({ id: z.string() }).nullable(),
          })
        ),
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
    ... on Refund { id state total lines { orderLineId quantity } }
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
      lines: z.array(z.object({ orderLineId: z.string(), quantity: z.number() })),
    }),
    z.object({ __typename: z.string(), message: z.string().optional() }),
  ]),
});

type RefundResult = z.output<typeof RefundResultSchema>["refundOrder"];

interface RefundInput {
  amount?: number;
  shipping?: number;
  lines?: { orderLineId: string; quantity: number }[];
}

async function refundOrder(paymentId: string, input: RefundInput): Promise<RefundResult> {
  return (
    await run(server.admin, REFUND_MUTATION, { input: { paymentId, ...input } }, RefundResultSchema)
  ).refundOrder;
}

const MODIFY_MUTATION = `mutation($input: ModifyOrderInput!) {
  modifyOrder(input: $input) {
    __typename
    ... on Order { totalWithTax }
    ... on ErrorResult { message }
  }
}`;

const ModifyResultSchema = z.object({
  modifyOrder: z.object({ __typename: z.string(), totalWithTax: z.number().optional() }),
});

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

function helyesbitoRequest(code: string): { action: string; xml: string } | undefined {
  return invoiceRequests(code).findLast((request) =>
    request.xml.includes("<helyesbitoszamla>true</helyesbitoszamla>")
  );
}

function tetelBlocks(xml: string): string[] {
  return [...xml.matchAll(/<tetel>[\s\S]*?<\/tetel>/g)].map((match) => match[0]);
}

function tetelNamed(xml: string, name: string): string {
  const block = tetelBlocks(xml).find((candidate) =>
    candidate.includes(`<megnevezes>${name}</megnevezes>`)
  );

  if (block === undefined) {
    throw new Error(`No "${name}" line in the document: ${xml}`);
  }

  return block;
}

function lineGrosses(xml: string): number[] {
  return [...xml.matchAll(/<bruttoErtek>(-?\d+)<\/bruttoErtek>/g)].map((match) => Number(match[1]));
}

async function placedOrder(
  shippingCode: string,
  lines: LineSpec[] = [szalag(150)]
): Promise<{ shopper: ReturnType<typeof newShopper>; order: ShopOrder }> {
  const shopper = newShopper(server);

  for (const line of lines) {
    await addLine(shopper, line);
  }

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

describe("deposit refund", () => {
  it("allows refunding a COD deposit (Pending for the owner's settle)", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

    const fresh = await adminOrder(order.code);
    const payment = fresh.payments[0];

    expect(payment?.metadata["role"]).toBe("deposit");

    const result = await refundOrder(payment?.id ?? "", { amount: 6000 });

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
    const refund = await refundOrder(fresh.payments[0]?.id ?? "", { amount: 6000 });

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

    const refund = await refundOrder(paymentId ?? "", { amount: 5000 });

    expect("state" in refund && refund.state).toBe("Settled");

    const rows = await settledRows(order.code, "helyesbito");
    const correction = rows.at(0);

    expect(correction?.refundId).toBe(Number("id" in refund ? refund.id : ""));
    expect(Number(correction?.amount)).toBe(-5000);

    const request = helyesbitoRequest(order.code);
    const xml = request?.xml ?? "";

    expect(xml).toContain("<helyesbitoszamla>true</helyesbitoszamla>");
    expect(xml).toContain(
      `<helyesbitettSzamlaszam>${szamla?.documentNumber}</helyesbitettSzamlaszam>`
    );
    expect(tetelBlocks(xml)).toHaveLength(1);
    expect(tetelNamed(xml, `Visszatérítés — Babasarok rendelés #${order.code}`)).toContain(
      "<bruttoErtek>-5000</bruttoErtek>"
    );
  });

  it("itemizes the refunded product and shipping lines on the helyesbítő", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas", [
      parna({ material: "int-pamut" }),
      szalag(150),
    ]);
    const placed = await adminOrder(order.code);

    expect(placed.totalWithTax).toBe(10_500);

    await settleBarion(shopper, order, placed.totalWithTax);

    const settled = await adminOrder(order.code);
    const paymentId = settled.payments[0]?.id;
    const parnaLine = order.lines.find((line) => line.productVariant.sku === "int-parna");

    expect(paymentId).toBeDefined();
    expect(parnaLine).toBeDefined();

    if (paymentId === undefined || parnaLine === undefined) {
      throw new Error("the placed order lacks its Barion payment or párna line");
    }

    const szamla = (await settledRows(order.code, "szamla")).at(0);
    const refund = await refundOrder(paymentId, {
      lines: [{ orderLineId: parnaLine.id, quantity: 1 }],
      shipping: 2500,
    });

    if (!("state" in refund)) {
      throw new Error(`the refund was refused: ${refund.message ?? "ismeretlen hiba"}`);
    }

    expect(refund.state).toBe("Settled");
    expect(refund.total).toBe(7500);
    expect(refund.lines).toEqual([{ orderLineId: parnaLine.id, quantity: 1 }]);

    const correction = (await settledRows(order.code, "helyesbito")).at(0);

    expect(correction?.refundId).toBe(Number(refund.id));
    expect(Number(correction?.amount)).toBe(-7500);

    const xml = helyesbitoRequest(order.code)?.xml ?? "";

    expect(xml).toContain("<helyesbitoszamla>true</helyesbitoszamla>");
    expect(xml).toContain(
      `<helyesbitettSzamlaszam>${szamla?.documentNumber}</helyesbitettSzamlaszam>`
    );
    expect(tetelBlocks(xml)).toHaveLength(2);

    const product = tetelNamed(xml, "Párna");

    expect(product).toContain("<mennyiseg>1</mennyiseg>");
    expect(product).toContain("<afakulcs>AAM</afakulcs>");
    expect(product).toContain("<bruttoErtek>-5000</bruttoErtek>");

    const shipping = tetelNamed(xml, "Szállítás");

    expect(shipping).toContain("<mennyiseg>1</mennyiseg>");
    expect(shipping).toContain("<bruttoErtek>-2500</bruttoErtek>");
    expect(lineGrosses(xml).reduce((sum, gross) => sum + gross, 0)).toBe(-7500);
  });

  it("itemizes the helyesbítő for an order-modification reduction refund", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas", [szalag(120, 2)]);
    const placed = await adminOrder(order.code);

    await settleBarion(shopper, order, placed.totalWithTax);

    const settled = await adminOrder(order.code);
    const szamla = (await settledRows(order.code, "szamla")).at(0);
    const payment = settled.payments[0];
    const line = settled.lines[0];

    expect(szamla?.documentNumber).toMatch(/^FAKE-2026-/);
    expect(payment?.state).toBe("Settled");
    expect(line?.quantity).toBe(2);

    if (payment === undefined || line === undefined) {
      throw new Error("the settled order lacks its payment or line");
    }

    expect(await transitionOrder(server, placed, "Modifying")).toBe("Modifying");

    const modified = await run(
      server.admin,
      MODIFY_MUTATION,
      {
        input: {
          orderId: placed.id,
          dryRun: false,
          adjustOrderLines: [{ orderLineId: line.id, quantity: 1 }],
          refunds: [{ paymentId: payment.id, amount: 2400 }],
        },
      },
      ModifyResultSchema
    );

    expect(modified.modifyOrder).toMatchObject({ __typename: "Order", totalWithTax: 4900 });

    const afterModify = await adminOrder(order.code);
    const modification = afterModify.modifications.at(0);

    expect(modification?.priceChange).toBe(-2400);
    expect(modification?.refund).not.toBeNull();

    const correction = (await settledRows(order.code, "helyesbito")).at(0);

    expect(correction?.refundId).toBe(Number(modification?.refund?.id));
    expect(Number(correction?.amount)).toBe(-2400);

    const xml = helyesbitoRequest(order.code)?.xml ?? "";

    expect(xml).toContain(
      `<helyesbitettSzamlaszam>${szamla?.documentNumber}</helyesbitettSzamlaszam>`
    );
    expect(xml).not.toContain("Visszatérítés");
    expect(tetelBlocks(xml)).toHaveLength(1);

    const product = tetelNamed(xml, "Szalag");

    expect(product).toContain("<mennyiseg>1</mennyiseg>");
    expect(product).toContain("<bruttoErtek>-2400</bruttoErtek>");
  });

  it("keeps the generic correction line when an override amount undershoots the refunded lines", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas", [
      parna({ material: "int-pamut" }),
      szalag(150),
    ]);
    const placed = await adminOrder(order.code);

    await settleBarion(shopper, order, placed.totalWithTax);

    const settled = await adminOrder(order.code);
    const paymentId = settled.payments[0]?.id;
    const parnaLine = order.lines.find((line) => line.productVariant.sku === "int-parna");

    if (paymentId === undefined || parnaLine === undefined) {
      throw new Error("the placed order lacks its Barion payment or párna line");
    }

    const refund = await refundOrder(paymentId, {
      amount: 2000,
      lines: [{ orderLineId: parnaLine.id, quantity: 1 }],
    });

    if (!("state" in refund)) {
      throw new Error(`the refund was refused: ${refund.message ?? "ismeretlen hiba"}`);
    }

    expect(refund.state).toBe("Settled");
    expect(refund.total).toBe(2000);
    expect(refund.lines).toEqual([{ orderLineId: parnaLine.id, quantity: 1 }]);

    const correction = (await settledRows(order.code, "helyesbito")).at(0);

    expect(correction?.refundId).toBe(Number(refund.id));
    expect(Number(correction?.amount)).toBe(-2000);

    const xml = helyesbitoRequest(order.code)?.xml ?? "";

    expect(tetelBlocks(xml)).toHaveLength(1);
    expect(tetelNamed(xml, `Visszatérítés — Babasarok rendelés #${order.code}`)).toContain(
      "<bruttoErtek>-2000</bruttoErtek>"
    );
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

    const refund = await refundOrder(paymentId ?? "", { amount: placed.totalWithTax });

    expect("state" in refund && refund.state).toBe("Settled");

    const rows = await settledRows(order.code, "storno");
    const storno = rows.at(0);

    expect(storno?.refundId).toBe(Number("id" in refund ? refund.id : ""));
    expect(Number(storno?.amount)).toBe(-Number(szamla?.amount));

    const request = stornoRequest(szamla?.documentNumber ?? "");

    expect(request?.xml).toContain(`<szamlaszam>${szamla?.documentNumber}</szamlaszam>`);
  });
});
