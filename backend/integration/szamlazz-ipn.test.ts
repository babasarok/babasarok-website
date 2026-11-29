/**
 * Seam: the Számlázz.hu IPN receiver and the reconciliation sweep (ADR 0021
 * §5, slice 4 part B) against the in-process fake Számla Agent. The receiver
 * is the fast path (the re-queried document state records the payment or
 * flags the order, never the pushed amounts), the sweep the correctness
 * mechanism (a lost IPN is reconciled on the next run); both converge on the
 * same apply function, so duplicates collapse and the végszámla is only ever
 * confirmed, not recorded.
 */
import { ChannelService, RequestContextService, TransactionalConnection } from "@vendure/core";
import type { RequestContext } from "@vendure/core";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Repository } from "typeorm";
import { FakeSzamlazzAgent } from "../dist/plugins/invoicing/fake-szamlazz-agent";
import { IssuedDocument } from "../dist/plugins/invoicing/issued-document.entity";
import { SZAMLAZZ_AGENT } from "../dist/plugins/invoicing/invoicing.service";
import { SzamlazzSweepService } from "../dist/plugins/invoicing/szamlazz-sweep.service";
import { EMAIL_OUT_DIR, run, startServer, type IntegrationServer } from "./harness";
import { seedCatalog } from "./fixtures";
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
let documents: Repository<IssuedDocument>;

const IPN_TOKEN = process.env["TEST_SZAMLAZZ_IPN_TOKEN"] ?? "";

if (IPN_TOKEN === "") {
  throw new Error("The IPN receiver tests need TEST_SZAMLAZZ_IPN_TOKEN in integration.env.");
}

const INTENT_QUERY = `mutation($orderCode: String!) { createBarionPaymentIntent(orderCode: $orderCode) { paymentId } }`;

const IntentSchema = z.object({
  createBarionPaymentIntent: z.object({ paymentId: z.string() }),
});

const SWITCH_MUTATION = `mutation($orderCode: String!) { switchPendingOrderToBankTransfer(orderCode: $orderCode) }`;

const SwitchSchema = z.object({ switchPendingOrderToBankTransfer: z.string() });

const DEPOSIT_MUTATION = `mutation($orderId: ID!) {
  recordDepositPayment(orderId: $orderId) { id state }
}`;

const LifecycleSchema = z.object({
  recordDepositPayment: z.object({ id: z.string(), state: z.string() }).optional().nullable(),
});

const ADMIN_TRANSITION = `mutation($id: ID!, $state: String!) {
  transitionOrderToState(id: $id, state: $state) {
    __typename ... on Order { id state } ... on OrderStateTransitionError { message }
  }
}`;

const TransitionSchema = z.object({
  transitionOrderToState: z.union([
    z.object({ __typename: z.literal("Order"), state: z.string() }),
    z.object({
      __typename: z.enum(["OrderStateTransitionError", "OrderTransitionBlockedError"]),
      message: z.string(),
    }),
  ]),
});

const REMAINDER_MUTATION = `mutation($input: ManualPaymentInput!) {
  addManualPaymentToOrder(input: $input) {
    __typename ... on Order { id state }
    ... on ManualPaymentStateError { errorCode message }
  }
}`;

const RemainderSchema = z.object({
  addManualPaymentToOrder: z.union([
    z.object({ __typename: z.literal("Order"), state: z.string() }),
    z.object({ __typename: z.literal("ManualPaymentStateError"), message: z.string() }),
  ]),
});

const ADMIN_ORDER_QUERY = `query($code: String!) {
  orders(options: { filter: { code: { eq: $code } } }) {
    items { id code state totalWithTax payments { method amount state transactionId metadata } }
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
            method: z.string(),
            amount: z.number(),
            state: z.string(),
            transactionId: z.string().nullable(),
            metadata: z.record(z.string(), z.unknown()),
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

const HISTORY_QUERY = `query($id: ID!) {
  order(id: $id) { history { items { type isPublic data } } }
}`;

const HistorySchema = z.object({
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
});

async function notesOf(orderId: string): Promise<string[]> {
  const data = await run(server.admin, HISTORY_QUERY, { id: orderId }, HistorySchema);

  return data.order.history.items
    .filter((item) => item.type === "ORDER_NOTE" && !item.isPublic)
    .map((item) => String(item.data["note"]));
}

/** The jobs run in-process but asynchronously: the rows land within a second or two. */
async function waitForIssued(
  code: string,
  predicate: (rows: IssuedDocument[]) => boolean
): Promise<IssuedDocument[]> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const rows = await documents.find({ where: { orderCode: code } });

    if (predicate(rows)) {
      return rows;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`The issued documents of order ${code} did not land in time.`);
}

async function documentNumber(code: string, kind: string): Promise<string> {
  const rows = await waitForIssued(code, (current) => current.some((row) => row.kind === kind));

  const row = rows.find((candidate) => candidate.kind === kind);

  if (!row) {
    throw new Error(`No ${kind} row for ${code}.`);
  }

  return row.documentNumber;
}

/** The jobs run in-process but asynchronously: the state lands within a second or two. */
async function waitForState(code: string, state: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await adminOrder(code)).state === state) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const stuck = await adminOrder(code);

  throw new Error(
    `Order ${code} did not reach ${state} in time (stuck in ${stuck.state} with ${JSON.stringify(stuck.payments)}).`
  );
}

async function postIpn(token: string, fields: Record<string, string>): Promise<Response> {
  return fetch(`http://localhost:4010/payments/szamlazz/ipn/${token}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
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
      gross,
      ...(paymentDeadline === undefined ? {} : { paymentDeadline }),
      payments: amounts.map((amount, index) => ({
        date: `2026-11-${String(20 + index).padStart(2, "0")}`,
        method: "átutalás",
        amount,
      })),
    },
  };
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

/** The bank-transfer switch issues the díjbekérő: the order sits in ArrangingPayment. */
async function switchedOrder(
  shippingCode: string
): Promise<{ order: ShopOrder; dijbekero: string }> {
  const { shopper, order } = await placedOrder(shippingCode);

  await run(shopper.client, INTENT_QUERY, { orderCode: order.code }, IntentSchema);
  await run(shopper.client, SWITCH_MUTATION, { orderCode: order.code }, SwitchSchema);

  const dijbekero = await documentNumber(order.code, "dijbekero");

  return { order, dijbekero };
}

/** The COD branch through the végszámla: deposit, early remainder, settle. */
async function settledCodOrder(): Promise<{ order: ShopOrder; vegszamla: string }> {
  const { order } = await placedOrder("gls-utanvet");
  const placed = await adminOrder(order.code);

  await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

  const toAdditional = await run(
    server.admin,
    ADMIN_TRANSITION,
    { id: placed.id, state: "ArrangingAdditionalPayment" },
    TransitionSchema
  );

  if (toAdditional.transitionOrderToState.__typename !== "Order") {
    throw new Error(toAdditional.transitionOrderToState.message);
  }

  const remainder = await run(
    server.admin,
    REMAINDER_MUTATION,
    { input: { orderId: placed.id, method: "bank-transfer", metadata: { role: "remainder" } } },
    RemainderSchema
  );

  if (remainder.addManualPaymentToOrder.__typename !== "Order") {
    throw new Error(remainder.addManualPaymentToOrder.message);
  }

  const settled = await run(
    server.admin,
    ADMIN_TRANSITION,
    { id: placed.id, state: "PaymentSettled" },
    TransitionSchema
  );

  if (settled.transitionOrderToState.__typename !== "Order") {
    throw new Error(settled.transitionOrderToState.message);
  }

  const vegszamla = await documentNumber(order.code, "vegszamla");

  return { order, vegszamla };
}

async function flagEmails(code: string, count: number): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const files = (await readdir(EMAIL_OUT_DIR).catch(() => [])).filter((file) =>
      file.includes(code.toLowerCase())
    );
    const flagged: string[] = [];

    for (const file of files) {
      const parsed = EmailFileSchema.safeParse(
        JSON.parse(await readFile(path.join(EMAIL_OUT_DIR, file), "utf8"))
      );

      if (parsed.success && parsed.data.subject.includes("Fizetés-figyelmeztetés")) {
        flagged.push(parsed.data.body);
      }
    }

    if (flagged.length >= count) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Expected ${count} flag emails for ${code} in ${EMAIL_OUT_DIR}.`);
}

const EmailFileSchema = z.object({ subject: z.string(), body: z.string() });

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);

  const szamlazzAgent: unknown = server.app.get(SZAMLAZZ_AGENT);

  if (!(szamlazzAgent instanceof FakeSzamlazzAgent)) {
    throw new TypeError(
      "the integration suite must run against the in-process fake Számlázz Agent"
    );
  }

  agent = szamlazzAgent;
  sweep = server.app.get(SzamlazzSweepService);
  documents = server.app.get(TransactionalConnection).rawConnection.getRepository(IssuedDocument);
});

afterAll(async () => {
  await server.stop();
});

async function sweepContext(): Promise<RequestContext> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();

  return server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });
}

describe("the receiver route", () => {
  it("answers 404 without the URL token (an unset secret accepts nothing)", async () => {
    const response = await postIpn("not-the-secret", { szlahu_szamlaszam: "X" });

    expect(response.status).toBe(404);
  });

  it("answers 200 even on a garbage body", async () => {
    const response = await postIpn(IPN_TOKEN, { no: "szlahu fields at all" });

    expect(response.status).toBe(200);
  });

  it("answers 200 for a document no order names", async () => {
    const response = await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: "TULAJ-2026-99",
      szlahu_kifizetettbrutto: "5000",
    });

    expect(response.status).toBe(200);
  });
});

describe("the díjbekérő IPN (full prepay)", () => {
  it("records the transferred amount, settles the order and fires the számla", async () => {
    const { order, dijbekero } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    agent.stageQuery(
      dijbekero,
      documentStateFor(dijbekero, "D", placed.totalWithTax, [placed.totalWithTax])
    );

    const ack = await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: dijbekero,
      szlahu_rendelesszam: order.code,
      szlahu_bruttovegosszeg: String(placed.totalWithTax),
      szlahu_kifizetettbrutto: String(placed.totalWithTax),
      szlahu_fizetesmod: "átutalás",
    });

    expect(ack.status).toBe(200);

    await waitForState(order.code, "PaymentSettled");

    const settled = await adminOrder(order.code);

    expect(settled.payments).toEqual([
      {
        method: "bank-transfer",
        amount: placed.totalWithTax,
        state: "Settled",
        transactionId: dijbekero,
        metadata: { role: "full", szamlazzDocument: dijbekero },
      },
    ]);

    await waitForIssued(order.code, (rows) => rows.some((row) => row.kind === "szamla"));
  });

  it("converges on a duplicate IPN without recording twice", async () => {
    const { order, dijbekero } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    agent.stageQuery(
      dijbekero,
      documentStateFor(dijbekero, "D", placed.totalWithTax, [placed.totalWithTax])
    );

    const fields = {
      szlahu_szamlaszam: dijbekero,
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: String(placed.totalWithTax),
    };

    await postIpn(IPN_TOKEN, fields);
    await waitForState(order.code, "PaymentSettled");
    await postIpn(IPN_TOKEN, fields);
    await postIpn(IPN_TOKEN, fields);

    expect((await adminOrder(order.code)).payments).toHaveLength(1);

    const rows = await waitForIssued(order.code, (rows) =>
      rows.some((row) => row.kind === "szamla")
    );

    expect(rows.filter((row) => row.kind === "szamla")).toHaveLength(1);
  });

  it("records a partial transfer and holds the order until the rest arrives", async () => {
    const { order, dijbekero } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    agent.stageQuery(dijbekero, documentStateFor(dijbekero, "D", placed.totalWithTax, [1000]));

    await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: dijbekero,
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: "1000",
    });

    const partial = await adminOrder(order.code);

    expect(partial.state).toBe("ArrangingPayment");
    expect(partial.payments).toEqual([
      {
        method: "bank-transfer",
        amount: 1000,
        state: "Settled",
        transactionId: dijbekero,
        metadata: { role: "full", szamlazzDocument: dijbekero },
      },
    ]);

    agent.stageQuery(
      dijbekero,
      documentStateFor(dijbekero, "D", placed.totalWithTax, [1000, placed.totalWithTax - 1000])
    );

    await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: dijbekero,
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: String(placed.totalWithTax),
    });

    await waitForState(order.code, "PaymentSettled");
  });
});

describe("the előlegszámla IPN (deposit via transfer)", () => {
  it("records the deposit and moves the order to DepositPaid", async () => {
    const { order, dijbekero } = await switchedOrder("gls-utanvet");

    agent.stageQuery(dijbekero, documentStateFor(dijbekero, "D", 6000, [6000]));

    const ack = await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: dijbekero,
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: "6000",
    });

    expect(ack.status).toBe(200);

    await waitForState(order.code, "DepositPaid");

    const deposited = await adminOrder(order.code);

    expect(deposited.payments).toEqual([
      {
        method: "bank-transfer",
        amount: 6000,
        state: "Settled",
        transactionId: dijbekero,
        metadata: { role: "deposit" },
      },
    ]);

    await waitForIssued(order.code, (rows) => rows.some((row) => row.kind === "elolegszamla"));
  });
});

describe("the végszámla IPN (the COD remainder's confirmation)", () => {
  it("flags the order for the owner: note and email, never a payment", async () => {
    const { order, vegszamla } = await settledCodOrder();
    const before = await adminOrder(order.code);

    agent.stageQuery(
      vegszamla,
      documentStateFor(vegszamla, "VS", before.totalWithTax, [before.totalWithTax])
    );

    const ack = await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: vegszamla,
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: String(before.totalWithTax),
    });

    expect(ack.status).toBe(200);

    const after = await adminOrder(order.code);

    expect(after.state).toBe("PaymentSettled");
    expect(after.payments).toHaveLength(before.payments.length);

    const notes = await notesOf(before.id);
    const flag = notes.find((note) => note.includes("végszámla"));

    expect(flag).toContain(vegszamla);
    expect(flag).toContain(String(before.totalWithTax));
    expect(flag).toContain("2026-11-20");

    const row = await documents.findOneByOrFail({ documentNumber: vegszamla });

    expect(row.ownerFlaggedAt).not.toBeNull();

    await flagEmails(order.code, 1);

    await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: vegszamla,
      szlahu_rendelesszam: order.code,
    });

    expect((await adminOrder(order.code)).payments).toHaveLength(before.payments.length);
    await flagEmails(order.code, 1);
  });
});

describe("an unresolvable IPN", () => {
  it("notes the owner-issued document on the order and changes nothing", async () => {
    const { order } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    const ack = await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: "TULAJ-2026-7",
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: "5000",
    });

    expect(ack.status).toBe(200);

    const notes = await notesOf(placed.id);
    const flagged = notes.find((note) => note.includes("TULAJ-2026-7"));

    expect(flagged).toBeDefined();

    const after = await adminOrder(order.code);

    expect(after.payments).toHaveLength(0);
    expect(after.state).toBe("ArrangingPayment");

    expect(agent.queries.every((query) => query.documentNumber !== "TULAJ-2026-7")).toBe(true);
  });
});

describe("the reconciliation sweep", () => {
  it("reconciles a lost IPN: the swept order records and settles", async () => {
    const { order, dijbekero } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    agent.stageQuery(
      order.code,
      documentStateFor(dijbekero, "D", placed.totalWithTax, [placed.totalWithTax])
    );

    await sweep.sweep(await sweepContext());

    await waitForState(order.code, "PaymentSettled");

    const settled = await adminOrder(order.code);

    expect(settled.payments).toEqual([
      {
        method: "bank-transfer",
        amount: placed.totalWithTax,
        state: "Settled",
        transactionId: dijbekero,
        metadata: { role: "full", szamlazzDocument: dijbekero },
      },
    ]);
  });

  it("flags a deadline-passed unpaid díjbekérő for the owner", async () => {
    const { order, dijbekero } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    agent.stageQuery(
      order.code,
      documentStateFor(dijbekero, "D", placed.totalWithTax, [], "2026-11-01")
    );

    await sweep.sweep(await sweepContext());

    const notes = await notesOf(placed.id);
    const flagged = notes.find((note) => note.includes(dijbekero) && note.includes("határideje"));

    expect(flagged).toBeDefined();

    const row = await documents.findOneByOrFail({ documentNumber: dijbekero });

    expect(row.ownerFlaggedAt).not.toBeNull();

    await sweep.sweep(await sweepContext());

    const reflagged = (await notesOf(placed.id)).filter((note) => note.includes("határideje"));

    expect(reflagged).toHaveLength(1);
  });

  it("leaves the settled orders alone", async () => {
    const { order, dijbekero } = await switchedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    agent.stageQuery(
      dijbekero,
      documentStateFor(dijbekero, "D", placed.totalWithTax, [placed.totalWithTax])
    );

    await postIpn(IPN_TOKEN, {
      szlahu_szamlaszam: dijbekero,
      szlahu_rendelesszam: order.code,
    });

    await waitForState(order.code, "PaymentSettled");

    await sweep.sweep(await sweepContext());

    expect(agent.queries.every((query) => query.orderNumber !== order.code)).toBe(true);
  });
});
