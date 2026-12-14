/**
 * Seam: the invoicing plugin's deficit flows (issue #173) inside Vendure's
 * order flow, against the in-process fake Számla Agent. The buyer's
 * bank-transfer choice in `ArrangingAdditionalPayment` (the demand seam's
 * event, published here the way the order page's option does) mints the
 * delta díjbekérő for the deficit — once per deficit, the stale one
 * withdrawn and re-issued on a further raise like any unpaid díjbekérő; the
 * Számlázz.hu IPN and the sweep record the arriving transfer in the deficit
 * state and settle the order; and a paid increase on an already-invoiced
 * order is documented by a positive helyesbítő referencing the settlement
 * document — one per settled payment, never twice.
 */
import {
  ChannelService,
  EventBus,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import type { RequestContext } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Repository } from "typeorm";
import { bankTransferDemand } from "../src/bank-transfer-handler";
import { STOREFRONTS } from "../src/shared/storefront";
import { OrderDemandChosenEvent } from "../dist/plugins/invoicing/order-demand-chosen-event";
import { FakeGlsClient } from "../dist/plugins/gls/fake-gls-client";
import { GLS_CLIENT, GlsService } from "../dist/plugins/gls/gls.service";
import { FakeSzamlazzAgent } from "../dist/plugins/invoicing/fake-szamlazz-agent";
import { IssuedDocument } from "../dist/plugins/invoicing/issued-document.entity";
import { InvoicingService, SZAMLAZZ_AGENT } from "../dist/plugins/invoicing/invoicing.service";
import { SzamlazzSweepService } from "../dist/plugins/invoicing/szamlazz-sweep.service";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { seedEurReadyMade, placedEurOrder } from "./eur-storefront";
import { seedCatalog } from "./fixtures";
import {
  GLS_SENDER,
  fulfill,
  handlerError,
  placeOrder,
  recordDeposit,
  setSender,
  transitionOrder,
  type Placed,
} from "./gls-flow";
import { apiBaseUrl, run, startServer, waitForIssued, type IntegrationServer } from "./harness";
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
let agent: FakeSzamlazzAgent;
let sweep: SzamlazzSweepService;
let invoicing: InvoicingService;
let gls: FakeGlsClient;
let barion: FakeBarionClient;
let documents: Repository<IssuedDocument>;

const IPN_TOKEN = process.env["TEST_SZAMLAZZ_IPN_TOKEN"] ?? "";

if (IPN_TOKEN === "") {
  throw new Error("The IPN receiver tests need TEST_SZAMLAZZ_IPN_TOKEN in integration.env.");
}

const REMAINDER_MUTATION = `mutation($orderId: ID!, $method: String!, $transactionId: String) {
  addManualPaymentToOrder(input: { orderId: $orderId, method: $method, transactionId: $transactionId, metadata: {} }) {
    __typename ... on Order { id state }
    ... on ManualPaymentStateError { message }
  }
}`;

const RemainderSchema = z.object({
  addManualPaymentToOrder: z.union([
    z.object({ __typename: z.literal("Order"), id: z.string(), state: z.string() }),
    z.object({ __typename: z.string(), message: z.string() }),
  ]),
});

const MODIFY = `mutation($input: ModifyOrderInput!) {
  modifyOrder(input: $input) {
    __typename
    ... on Order { totalWithTax }
    ... on ErrorResult { message }
  }
}`;

const ModifyResult = z.object({
  modifyOrder: z.object({ __typename: z.string(), totalWithTax: z.number().optional() }),
});

const ADMIN_ORDER_QUERY = `query($code: String!) {
  orders(options: { filter: { code: { eq: $code } } }) {
    items { id code state totalWithTax lines { id quantity } payments { id method state amount metadata } }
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
            method: z.string(),
            state: z.string(),
            amount: z.number(),
            metadata: z.record(z.string(), z.unknown()),
          })
        ),
      })
    ),
  }),
});

type AdminOrder = z.output<typeof AdminOrderSchema>["orders"]["items"][number];

/** The admin superset sees every channel's orders; the mutations run in the order's own channel. */
async function adminOrder(code: string): Promise<AdminOrder> {
  const data = await run(server.supersetAdmin, ADMIN_ORDER_QUERY, { code }, AdminOrderSchema);
  const order = data.orders.items.at(0);

  if (!order) {
    throw new Error(`No order with code ${code}.`);
  }

  return order;
}

async function waitForState(code: string, state: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await adminOrder(code)).state === state) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Order ${code} did not reach ${state} in time.`);
}

/** The jobs run in-process but asynchronously; a re-fired event has landed within this wait. */
async function settleQueue(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 2500));
}

function agentRequests(code: string, kindFlag: string): { action: string; xml: string }[] {
  return agent.requests.filter(
    (request) =>
      request.xml.includes(`<rendelesSzam>${code}</rendelesSzam>`) && request.xml.includes(kindFlag)
  );
}

async function placedTransferOrder(
  shippingCode: string,
  lines = [szalag(300)]
): Promise<{ shopper: ReturnType<typeof newShopper>; order: ShopOrder }> {
  const shopper = newShopper(server);

  for (const line of lines) {
    await addLine(shopper, line);
  }

  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, shippingCode);
  await setOrderNotes(shopper, {
    message: "",
    termsAccepted: true,
    paymentChoice: "bank-transfer",
  });

  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

/** The transfer arrives: the dashboard's manual recording against the díjbekérő's number (the pairing reference). */
async function recordTransfer(order: Placed, dijbekeroNumber: string): Promise<void> {
  const recorded = await run(
    server.admin,
    REMAINDER_MUTATION,
    { orderId: order.id, method: "bank-transfer", transactionId: dijbekeroNumber },
    RemainderSchema
  );
  const result = recorded.addManualPaymentToOrder;

  if (!("state" in result)) {
    throw new Error(result.message);
  }
}

/** Raises the order by another szalag unit (the admin is in the order's own channel). */
async function raiseTotal(order: Placed, quantity: number): Promise<number> {
  await transitionOrder(server, order, "Modifying");
  const lineId = order.lines[0]?.id;

  if (lineId === undefined) {
    throw new Error("the fixture order has no line");
  }

  const modified = await run(
    server.admin,
    MODIFY,
    {
      input: {
        orderId: order.id,
        dryRun: false,
        adjustOrderLines: [{ orderLineId: lineId, quantity }],
      },
    },
    ModifyResult
  );

  if (
    modified.modifyOrder.__typename !== "Order" ||
    modified.modifyOrder.totalWithTax === undefined
  ) {
    throw new Error("the raise was refused");
  }

  return modified.modifyOrder.totalWithTax;
}

/** The buyer picks bank transfer for the deficit on the order page (the demand seam's event). */
async function demandBankTransfer(orderCode: string): Promise<void> {
  await server.app.get(EventBus).publish(new OrderDemandChosenEvent(orderCode, bankTransferDemand));
}

interface DeficitOrder {
  order: Placed;
  totalBeforeRaise: number;
  raisedTotal: number;
  deficit: number;
  szamlaNumber: string;
  originalNumber: string;
  deltaNumber: string;
}

/** A transfer-paid, invoiced order raised into `ArrangingAdditionalPayment`, its delta díjbekérő issued. */
async function deficitOrder(): Promise<DeficitOrder> {
  const { order: shopOrder } = await placedTransferOrder("gls-elore-utalas");
  const placed = await adminOrder(shopOrder.code);

  const original = await waitForIssued(server, placed.code, (rows) =>
    rows.some((row) => row.kind === "dijbekero")
  ).then((rows) => rows.find((row) => row.kind === "dijbekero"));

  if (original === undefined) {
    throw new Error("the placement díjbekérő did not land");
  }

  await recordTransfer(placed, original.documentNumber);
  await waitForState(placed.code, "PaymentSettled");

  const settledRows = await waitForIssued(server, placed.code, (rows) =>
    rows.some((row) => row.kind === "szamla")
  );
  const szamlaNumber = settledRows.find((row) => row.kind === "szamla")?.documentNumber;

  if (szamlaNumber === undefined) {
    throw new Error("the settlement számla did not land");
  }

  const raisedTotal = await raiseTotal(placed, 2);

  await transitionOrder(server, placed, "ArrangingAdditionalPayment");

  const deficit = raisedTotal - placed.totalWithTax;

  await demandBankTransfer(placed.code);

  const delta = await waitForIssued(server, placed.code, (current) =>
    current.some((row) => row.kind === "dijbekero" && row.amount === deficit)
  ).then((rows) => rows.find((row) => row.kind === "dijbekero" && row.amount === deficit));

  if (delta === undefined) {
    throw new Error("the delta díjbekérő did not land");
  }

  return {
    order: placed,
    totalBeforeRaise: placed.totalWithTax,
    raisedTotal,
    deficit,
    szamlaNumber,
    originalNumber: original.documentNumber,
    deltaNumber: delta.documentNumber,
  };
}

function documentStateFor(
  documentNumber: string,
  tipus: string,
  gross: number,
  amounts: number[],
  paymentDeadline?: string
): {
  ok: true;
  state: {
    documentNumber: string;
    tipus: string;
    currencyCode: string;
    gross: number;
    paymentDeadline?: string;
    payments: { date: string; method: string; amount: number }[];
  };
} {
  return {
    ok: true,
    state: {
      documentNumber,
      tipus,
      currencyCode: "HUF",
      gross,
      ...(paymentDeadline === undefined ? {} : { paymentDeadline }),
      payments: amounts.map((amount, index) => ({
        date: `2026-12-${String(10 + index).padStart(2, "0")}`,
        method: "átutalás",
        amount,
      })),
    },
  };
}

async function postIpn(fields: Record<string, string>): Promise<Response> {
  return fetch(`${apiBaseUrl()}/payments/szamlazz/ipn/${IPN_TOKEN}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

async function sweepContext(): Promise<RequestContext> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();

  return server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });
}

async function pollGls(): Promise<void> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(GlsService).pollStatuses(ctx);
}

async function privateNotes(orderId: string): Promise<string[]> {
  const data = await run(
    server.supersetAdmin,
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
    .map((item) => String(item.data["note"]));
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await setSender(server, GLS_SENDER);

  const szamlazzAgent: unknown = server.app.get(SZAMLAZZ_AGENT);

  if (!(szamlazzAgent instanceof FakeSzamlazzAgent)) {
    throw new TypeError(
      "the integration suite must run against the in-process fake Számlázz Agent"
    );
  }

  agent = szamlazzAgent;
  sweep = server.app.get(SzamlazzSweepService);
  invoicing = server.app.get(InvoicingService);
  documents = server.app.get(TransactionalConnection).rawConnection.getRepository(IssuedDocument);

  const glsClient: unknown = server.app.get(GLS_CLIENT);

  if (!(glsClient instanceof FakeGlsClient)) {
    throw new TypeError("expected FakeGlsClient in integration suite");
  }

  gls = glsClient;

  const barionClient: unknown = server.app.get(BARION_CLIENT);

  if (!(barionClient instanceof FakeBarionClient)) {
    throw new TypeError("the integration suite must run against the in-process fake Barion");
  }

  barion = barionClient;
});

afterAll(async () => {
  await server.stop();
});

describe("the delta díjbekérő", () => {
  it("issues the deficit's demand once when the buyer picks bank transfer in ArrangingAdditionalPayment", async () => {
    const ctx = await deficitOrder();

    expect(ctx.deficit).toBeGreaterThan(0);

    const rows = await documents.find({ where: { orderCode: ctx.order.code, kind: "dijbekero" } });

    expect(rows).toHaveLength(2);

    const delta = rows.find((row) => row.amount === ctx.deficit);

    expect(delta?.withdrawnAt).toBeNull();
    expect(delta?.fizmod).toBe("Átutalás");
    expect(rows.find((row) => row.amount === ctx.totalBeforeRaise)?.withdrawnAt).toBeNull();

    const request = agentRequests(ctx.order.code, "<dijbekero>true</dijbekero>").at(-1);

    expect(request?.xml).toContain("<fizmod>Átutalás</fizmod>");
    expect(request?.xml).toContain("Pótfizetés");
    expect(request?.xml).toContain(`<bruttoErtek>${ctx.deficit}</bruttoErtek>`);
    expect(request?.xml).not.toContain("<fizetve>true</fizetve>");

    await demandBankTransfer(ctx.order.code);
    await settleQueue();

    expect(agentRequests(ctx.order.code, "<dijbekero>true</dijbekero>")).toHaveLength(2);
    expect(
      await documents.find({ where: { orderCode: ctx.order.code, kind: "dijbekero" } })
    ).toHaveLength(2);
  });

  it("withdraws the stale delta and re-issues on the raise exit", async () => {
    const ctx = await deficitOrder();

    // Simulate a stale delta whose amount no longer matches the current deficit
    // (e.g. a subsequent raise while the prior delta is still unpaid).
    await documents.update({ documentNumber: ctx.deltaNumber }, { amount: ctx.deficit - 100 });
    await invoicing.enqueueReissueDeficitDijbekero({ orderCode: ctx.order.code });

    const rows = await waitForIssued(server, ctx.order.code, (current) => {
      const fresh = current.find(
        (row) =>
          row.kind === "dijbekero" &&
          row.amount === ctx.deficit &&
          row.documentNumber !== ctx.deltaNumber &&
          row.withdrawnAt === null
      );

      return fresh !== undefined;
    });

    const deltas = rows.filter((row) => row.kind === "dijbekero");

    expect(deltas).toHaveLength(3);

    const stale = deltas.find((row) => row.documentNumber === ctx.deltaNumber);

    expect(stale?.withdrawnAt).not.toBeNull();
    expect(agent.deletions.some((deletion) => deletion.documentNumber === ctx.deltaNumber)).toBe(
      true
    );

    const fresh = deltas.find(
      (row) => row.documentNumber !== ctx.deltaNumber && row.withdrawnAt === null
    );

    expect(fresh?.fizmod).toBe("Átutalás");
    expect(
      (await privateNotes(ctx.order.id)).some((note) =>
        note.includes("pótdíjbekérőt a rendszer törölte")
      )
    ).toBe(true);
  });
});

describe("the deficit's transfer arriving in ArrangingAdditionalPayment", () => {
  it("records the IPN's payment, settles the order and corrects the számla with a positive helyesbítő", async () => {
    const ctx = await deficitOrder();

    agent.stageQuery(
      ctx.deltaNumber,
      documentStateFor(ctx.deltaNumber, "D", ctx.deficit, [ctx.deficit])
    );

    const ack = await postIpn({
      szlahu_szamlaszam: ctx.deltaNumber,
      szlahu_rendelesszam: ctx.order.code,
      szlahu_bruttovegosszeg: String(ctx.deficit),
      szlahu_kifizetetettbrutto: String(ctx.deficit),
      szlahu_fizetesmod: "átutalás",
    });

    expect(ack.status).toBe(200);
    await waitForState(ctx.order.code, "PaymentSettled");

    const settled = await adminOrder(ctx.order.code);
    const deficitPayment = settled.payments.find(
      (payment) => payment.metadata["szamlazzDocument"] === ctx.deltaNumber
    );

    expect(deficitPayment?.amount).toBe(ctx.deficit);
    expect(deficitPayment?.state).toBe("Settled");
    expect(deficitPayment?.method).toBe("bank-transfer");

    const rows = await waitForIssued(server, ctx.order.code, (current) =>
      current.some((row) => row.kind === "helyesbito")
    );
    const correction = rows.find((row) => row.kind === "helyesbito");

    expect(Number(correction?.amount)).toBe(ctx.deficit);
    expect(correction?.fizmod).toBe("Átutalás");
    expect(correction?.refundId).toBeNull();
    expect(correction?.paymentId).toBe(Number(deficitPayment?.id));

    const request = agentRequests(ctx.order.code, "<helyesbitoszamla>true</helyesbitoszamla>").at(
      -1
    );

    expect(request?.xml).toContain(
      `<helyesbitettSzamlaszam>${ctx.szamlaNumber}</helyesbitettSzamlaszam>`
    );
    expect(request?.xml).toContain("Kiegészítő felszámítás");
    expect(request?.xml).toContain(`<bruttoErtek>${ctx.deficit}</bruttoErtek>`);
    expect(request?.xml).toContain("<fizetve>true</fizetve>");

    await postIpn({
      szlahu_szamlaszam: ctx.deltaNumber,
      szlahu_rendelesszam: ctx.order.code,
      szlahu_kifizetetettbrutto: String(ctx.deficit),
    });
    await settleQueue();

    expect((await adminOrder(ctx.order.code)).payments).toHaveLength(settled.payments.length);
    expect(
      await documents.find({ where: { orderCode: ctx.order.code, kind: "helyesbito" } })
    ).toHaveLength(1);
  });

  it("records a partial arrival and adds the rest on the next IPN", async () => {
    const ctx = await deficitOrder();
    const firstPart = Math.floor(ctx.deficit / 2);

    agent.stageQuery(
      ctx.deltaNumber,
      documentStateFor(ctx.deltaNumber, "D", ctx.deficit, [firstPart])
    );

    await postIpn({
      szlahu_szamlaszam: ctx.deltaNumber,
      szlahu_rendelesszam: ctx.order.code,
      szlahu_kifizetetettbrutto: String(firstPart),
    });

    await settleQueue();

    const partial = await adminOrder(ctx.order.code);

    expect(partial.state).toBe("ArrangingAdditionalPayment");
    expect(
      partial.payments.find((payment) => payment.metadata["szamlazzDocument"] === ctx.deltaNumber)
        ?.amount
    ).toBe(firstPart);

    agent.stageQuery(
      ctx.deltaNumber,
      documentStateFor(ctx.deltaNumber, "D", ctx.deficit, [firstPart, ctx.deficit - firstPart])
    );

    await postIpn({
      szlahu_szamlaszam: ctx.deltaNumber,
      szlahu_rendelesszam: ctx.order.code,
      szlahu_kifizetetettbrutto: String(ctx.deficit),
    });

    await waitForState(ctx.order.code, "PaymentSettled");

    expect(
      (await adminOrder(ctx.order.code)).payments.filter(
        (payment) => payment.metadata["szamlazzDocument"] === ctx.deltaNumber
      )
    ).toHaveLength(2);
  });

  it("documents each paid increase with its own positive helyesbítő", async () => {
    const ctx = await deficitOrder();

    // The first deficit's transfer arrives (the IPN) and settles the order.
    agent.stageQuery(
      ctx.deltaNumber,
      documentStateFor(ctx.deltaNumber, "D", ctx.deficit, [ctx.deficit])
    );

    await postIpn({
      szlahu_szamlaszam: ctx.deltaNumber,
      szlahu_rendelesszam: ctx.order.code,
      szlahu_kifizetetettbrutto: String(ctx.deficit),
    });
    await waitForState(ctx.order.code, "PaymentSettled");

    const first = await waitForIssued(server, ctx.order.code, (rows) =>
      rows.some((row) => row.kind === "helyesbito")
    );
    const firstCorrection = first.find((row) => row.kind === "helyesbito");

    if (firstCorrection === undefined) {
      throw new Error("the first correction did not land");
    }

    expect(firstCorrection.amount).toBe(ctx.deficit);

    // A second raise on the settled order mints its own delta díjbekérő: the
    // paid (satisfied) first one stops blocking, per deficit occurrence.
    const secondTotal = await raiseTotal(ctx.order, 3);

    await transitionOrder(server, ctx.order, "ArrangingAdditionalPayment");

    const secondDeficit = secondTotal - ctx.raisedTotal;

    await demandBankTransfer(ctx.order.code);

    const deltas = await waitForIssued(server, ctx.order.code, (current) => {
      const fresh = current.find(
        (row) =>
          row.kind === "dijbekero" &&
          row.documentNumber !== ctx.deltaNumber &&
          row.amount === secondDeficit
      );

      return fresh !== undefined && fresh.withdrawnAt === null;
    });
    const fresh = deltas.find(
      (row) =>
        row.kind === "dijbekero" &&
        row.documentNumber !== ctx.deltaNumber &&
        row.amount === secondDeficit
    );

    if (fresh === undefined) {
      throw new Error("the second delta díjbekérő did not land");
    }

    expect(fresh.withdrawnAt).toBeNull();

    agent.stageQuery(
      fresh.documentNumber,
      documentStateFor(fresh.documentNumber, "D", secondDeficit, [secondDeficit])
    );

    await postIpn({
      szlahu_szamlaszam: fresh.documentNumber,
      szlahu_rendelesszam: ctx.order.code,
      szlahu_kifizetetettbrutto: String(secondDeficit),
    });

    const rows = await waitForIssued(
      server,
      ctx.order.code,
      (current) => current.filter((row) => row.kind === "helyesbito").length === 2
    );
    const corrections = rows.filter((row) => row.kind === "helyesbito");

    expect(corrections.map((row) => row.amount).toSorted((a, b) => a - b)).toEqual([
      ctx.deficit,
      secondDeficit,
    ]);
    expect(new Set(corrections.map((row) => row.paymentId)).size).toBe(2);
    expect(rows.filter((row) => row.kind === "szamla")).toHaveLength(1);
    expect(agentRequests(ctx.order.code, "<helyesbitoszamla>true</helyesbitoszamla>")).toHaveLength(
      2
    );
  });
});

describe("the reconciliation sweep in ArrangingAdditionalPayment", () => {
  it("reconciles a lost IPN: records the deficit, settles and corrects", async () => {
    const ctx = await deficitOrder();

    agent.stageQuery(
      ctx.order.code,
      documentStateFor(ctx.deltaNumber, "D", ctx.deficit, [ctx.deficit])
    );

    await sweep.sweep(await sweepContext());

    await waitForState(ctx.order.code, "PaymentSettled");

    expect(
      (await adminOrder(ctx.order.code)).payments.some(
        (payment) => payment.metadata["szamlazzDocument"] === ctx.deltaNumber
      )
    ).toBe(true);
    expect(
      await waitForIssued(server, ctx.order.code, (rows) =>
        rows.some((row) => row.kind === "helyesbito")
      )
    ).toHaveLength(4);
  });

  it("converges on a repeated sweep without recording twice", async () => {
    const ctx = await deficitOrder();

    agent.stageQuery(
      ctx.order.code,
      documentStateFor(ctx.deltaNumber, "D", ctx.deficit, [ctx.deficit])
    );

    await sweep.sweep(await sweepContext());
    await waitForState(ctx.order.code, "PaymentSettled");
    await waitForIssued(server, ctx.order.code, (rows) =>
      rows.some((row) => row.kind === "helyesbito")
    );

    const settledPayments = (await adminOrder(ctx.order.code)).payments.length;

    await sweep.sweep(await sweepContext());
    await settleQueue();

    expect((await adminOrder(ctx.order.code)).payments).toHaveLength(settledPayments);
    expect(
      await documents.find({ where: { orderCode: ctx.order.code, kind: "helyesbito" } })
    ).toHaveLength(1);
  });

  it("does not re-record the already-paid original díjbekérő the sweep re-queries", async () => {
    const ctx = await deficitOrder();

    agent.stageQuery(
      ctx.order.code,
      documentStateFor(ctx.originalNumber, "D", ctx.totalBeforeRaise, [ctx.totalBeforeRaise])
    );

    await sweep.sweep(await sweepContext());
    await settleQueue();

    const order = await adminOrder(ctx.order.code);

    expect(order.state).toBe("ArrangingAdditionalPayment");
    expect(order.payments.filter((payment) => payment.method === "bank-transfer")).toHaveLength(1);
  });
});

describe("an EUR order's deficit", () => {
  it("mints no transfer document even when a transfer demand leaks in", async () => {
    const sku = await seedEurReadyMade(server, {
      name: "M173 pótfizetés EUR",
      slug: "m173-potfizetes-eur",
      sku: "m173-pot-eur",
      hufPrice: 15_000,
      eurPrice: 1999,
    });
    const { shopper, order } = await placedEurOrder(server, sku);
    const intent = await run(
      shopper.client,
      `mutation($orderCode: String!) { createBarionPaymentIntent(orderCode: $orderCode) { paymentId } }`,
      { orderCode: order.code },
      z.object({ createBarionPaymentIntent: z.object({ paymentId: z.string() }) })
    );

    barion.setStatus(intent.createBarionPaymentIntent.paymentId, "Succeeded", [
      {
        transactionId: "tx-eur-1",
        posTransactionId: "pos-eur-1",
        total: 1999,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);
    await fetch(
      `${apiBaseUrl()}/payments/barion/callback?paymentId=${intent.createBarionPaymentIntent.paymentId}`,
      { method: "POST" }
    );
    await waitForState(order.code, "PaymentSettled");

    const placed = await adminOrder(order.code);

    server.admin.setChannelToken(STOREFRONTS.eur.channel.token);

    try {
      const raised = await raiseTotal(placed, 2);

      expect(raised).toBeGreaterThan(placed.totalWithTax);
      await transitionOrder(server, placed, "ArrangingAdditionalPayment");
    } finally {
      server.admin.setChannelToken(STOREFRONTS.hu.channel.token);
    }

    await demandBankTransfer(order.code);
    await settleQueue();

    expect(agentRequests(order.code, "<dijbekero>true</dijbekero>")).toHaveLength(0);
    expect(
      await documents.find({ where: { orderCode: order.code, kind: "dijbekero" } })
    ).toHaveLength(0);
  });
});

describe("a COD order's increase", () => {
  it("rides the delivery: the végszámla carries the raised total and no online document appears", async () => {
    const placed = await placeOrder(server, "gls-utanvet", [szalag(120, 2), szalag(150)]);

    await recordDeposit(server, placed);

    await waitForIssued(server, placed.code, (rows) =>
      rows.some((row) => row.kind === "elolegszamla")
    );

    const raisedTotal = await raiseTotal(placed, 3);

    await transitionOrder(server, placed, "DepositPaid");

    // The fulfillment rides the raised order's own lines.
    const raised = await adminOrder(placed.code);
    const fulfillment = await fulfill(server, raised);

    if (!("trackingCode" in fulfillment)) {
      throw new Error(
        `Expected Fulfillment, got ${fulfillment.__typename}: ${fulfillment.message} ${handlerError(fulfillment) ?? ""}`
      );
    }

    const parcelNumber = Number(fulfillment.trackingCode);

    gls.setStatuses(parcelNumber, [
      { code: "03", date: Date.now() - 1000, description: "Kézbesítésre felvéve" },
    ]);
    await pollGls();

    gls.setStatuses(parcelNumber, [
      { code: "03", date: Date.now() - 1000, description: "Kézbesítésre felvéve" },
      { code: "05", date: Date.now(), description: "Kézbesítve" },
    ]);
    await pollGls();

    await waitForState(placed.code, "Delivered");

    const rows = await waitForIssued(server, placed.code, (current) =>
      current.some((row) => row.kind === "vegszamla")
    );

    expect(Number(rows.find((row) => row.kind === "vegszamla")?.amount)).toBe(raisedTotal);
    expect(rows.some((row) => row.kind === "szamla")).toBe(false);
    expect(rows.some((row) => row.kind === "helyesbito")).toBe(false);
    expect(rows.some((row) => row.kind === "dijbekero")).toBe(false);

    const eloleg = rows.find((row) => row.kind === "elolegszamla");
    const request = agentRequests(placed.code, "<vegszamla>true</vegszamla>").at(-1);

    expect(request?.xml).toContain("<fizmod>Utánvét</fizmod>");
    expect(request?.xml).toContain(
      `<elolegSzamlaszam>${eloleg?.documentNumber}</elolegSzamlaszam>`
    );
  });
});
