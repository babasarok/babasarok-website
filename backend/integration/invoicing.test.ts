/**
 * Seam: the invoicing plugin's event hooks and `issue-invoice` jobs inside
 * Vendure's order flow (ADR 0021 §6, slice 3) against the in-process fake
 * Számla Agent. The suite has no Számlázz.hu key (the config is off, the fake
 * serves), so every document lands as a fake-numbered IssuedDocument row and
 * the Agent's recorded XML is the document itself.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Repository } from "typeorm";
import {
  EventBus,
  Order,
  OrderStateTransitionEvent,
  RequestContext,
  TransactionalConnection,
} from "@vendure/core";
import { OrderDemandChosenEvent } from "../dist/plugins/invoicing/order-demand-chosen-event";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { FakeSzamlazzAgent } from "../dist/plugins/invoicing/fake-szamlazz-agent";
import { IssuedDocument } from "../dist/plugins/invoicing/issued-document.entity";
import {
  INVOICING_FIRING,
  InvoicingService,
  SZAMLAZZ_AGENT,
} from "../dist/plugins/invoicing/invoicing.service";
import { deadlineIn, isoDate } from "../src/plugins/invoicing/invoice-request";
import "../src/order-state-process";
import { seedCatalog, type Catalog, type ProductId } from "./fixtures";
import {
  apiBaseUrl,
  emailsFor,
  emailText,
  run,
  startServer,
  waitForIssued,
  type IntegrationServer,
} from "./harness";
import { kendo, szalag } from "./lines";
import {
  addLine,
  chooseShipping,
  newShopper,
  OTHER_BILLING_ADDRESS,
  OWNER_ACCOUNT,
  setAddress,
  setBillingAddress,
  setChannelBankAccount,
  setCustomer,
  setChannelVatMode,
  setOrderNotes,
  transitionTo,
  type Order as ShopOrder,
} from "./shop";

let server: IntegrationServer;
let barion: FakeBarionClient;
let agent: FakeSzamlazzAgent;
let invoicing: InvoicingService;
let documents: Repository<IssuedDocument>;
let catalog: Catalog;

const INTENT_QUERY = `mutation($orderCode: String!) { createBarionPaymentIntent(orderCode: $orderCode) { paymentId gatewayUrl } }`;

const IntentSchema = z.object({
  createBarionPaymentIntent: z.object({ paymentId: z.string() }),
});

const DEPOSIT_MUTATION = `mutation($orderId: ID!, $transactionId: String, $skipInvoice: Boolean) {
  recordDepositPayment(orderId: $orderId, transactionId: $transactionId, skipInvoice: $skipInvoice) { id state }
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
    items { id code state totalWithTax shippingWithTax payments { method amount state } }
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
        shippingWithTax: z.number(),
        payments: z.array(z.object({ method: z.string(), amount: z.number(), state: z.string() })),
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

async function waitForState(code: string, state: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await adminOrder(code)).state === state) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Order ${code} did not reach ${state} in time.`);
}

function agentRequests(code: string, kindFlag: string): { action: string; xml: string }[] {
  return agent.requests.filter(
    (request) =>
      request.xml.includes(`<rendelesSzam>${code}</rendelesSzam>`) && request.xml.includes(kindFlag)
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

/** The new tests' fixture: a total above the 6 000 Ft deposit, so the deposit and the full total differ. */
async function placedOrderWithChoice(
  shippingCode: string,
  paymentChoice: "barion" | "bank-transfer" | undefined,
  languageCode?: string
): Promise<{ shopper: ReturnType<typeof newShopper>; order: ShopOrder }> {
  const shopper = newShopper(server, languageCode);

  await addLine(shopper, szalag(300));
  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, shippingCode);
  await setOrderNotes(shopper, { message: "", termsAccepted: true, paymentChoice });

  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

/** The Barion full leg: a Succeeded callback settles the payment and the order. */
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

  await waitForState(order.code, "PaymentSettled");
}

beforeAll(async () => {
  server = await startServer();
  catalog = await seedCatalog(server);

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

  expect(server.app.get(INVOICING_FIRING)).toBe(true);

  documents = server.app.get(TransactionalConnection).rawConnection.getRepository(IssuedDocument);
});

afterAll(async () => {
  await server.stop();
});

describe("Barion full payment", () => {
  it("issues a paid számla with Bankkártya once the payment settles", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    await settleBarion(shopper, order, order.totalWithTax);

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "szamla")
    );
    const issued = rows.find((row) => row.kind === "szamla");

    expect(issued?.fizmod).toBe("Bankkártya");
    expect(Number(issued?.amount)).toBe(order.totalWithTax);
    expect(issued?.documentNumber).toMatch(/^FAKE-2026-/);

    const request = agentRequests(order.code, "<fizetve>true</fizetve>").at(0);

    expect(request?.action).toBe("invoice");
    expect(request?.xml).toContain(`<rendelesSzam>${order.code}</rendelesSzam>`);
    expect(request?.xml).toContain(`<szamlaKulsoAzon>${order.code}</szamlaKulsoAzon>`);
    expect(request?.xml).toContain("<szamlaszamElotag>INT</szamlaszamElotag>");
    expect(request?.xml).toContain("<fizmod>Bankkártya</fizmod>");
    expect(request?.xml).toContain(
      `<fizetesiHataridoDatum>${isoDate(new Date())}</fizetesiHataridoDatum>`
    );
    expect(request?.xml).toContain("<nev>Kovács Béla</nev>");
    expect(request?.xml).toContain("<irsz>3894</irsz>");
    expect(request?.xml).toContain("<telepules>Telkibánya</telepules>");
    expect(request?.xml).toContain("<cim>Fő u. 1.</cim>");
    expect(request?.xml).toContain("<email>vevo@example.com</email>");
    // The shipping rides the document as its own line, so the total matches the order.
    expect(request?.xml).toContain("<bruttoErtek>2500</bruttoErtek>");
  });
});

describe("The deposit leg", () => {
  it("issues the paid előlegszámla with the recorded deposit amount when the deposit confirms", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "elolegszamla")
    );
    const issued = rows.find((row) => row.kind === "elolegszamla");

    expect(issued?.fizmod).toBe("Átutalás");
    expect(Number(issued?.amount)).toBe(6000);

    const request = agentRequests(order.code, "<elolegszamla>true</elolegszamla>").at(0);

    expect(request?.xml).toContain("<fizetve>true</fizetve>");
    expect(request?.xml).toContain("<fizmod>Átutalás</fizmod>");
    expect(request?.xml).toContain(`Előleg — Babasarok rendelés #${order.code}`);
    expect(request?.xml).toContain("<bruttoErtek>6000</bruttoErtek>");
    // The shop is alanyi adómentes by default (the channel's VAT mode).
    expect(request?.xml).toContain("<afakulcs>AAM</afakulcs>");
    expect(request?.xml).toContain("<afaErtek>0</afaErtek>");
  });

  it("never issues twice: repeated hook firings are absorbed by the issued-document check", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "elolegszamla")
    );

    const entity = await documents.manager.findOneByOrFail(Order, { code: order.code });
    const ctx = RequestContext.empty();

    invoicing.handleTransition(
      new OrderStateTransitionEvent("ArrangingPayment", "DepositPaid", ctx, entity)
    );
    invoicing.handleTransition(
      new OrderStateTransitionEvent("ArrangingPayment", "DepositPaid", ctx, entity)
    );

    await new Promise((resolve) => setTimeout(resolve, 2000));

    expect(agentRequests(order.code, "<elolegszamla>true</elolegszamla>")).toHaveLength(1);
    expect(
      await documents.find({ where: { orderCode: order.code, kind: "elolegszamla" } })
    ).toHaveLength(1);
  });
});

describe("The COD remainder's settle-on-delivery leg", () => {
  it("issues the végszámla paired to the előlegszámla when the remainder settles", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);

    const depositRows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "elolegszamla")
    );
    const eloleg = depositRows.find((row) => row.kind === "elolegszamla");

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

    expect(remainder.addManualPaymentToOrder.state).toBe("ArrangingAdditionalPayment");

    const settled = await run(
      server.admin,
      ADMIN_TRANSITION,
      { id: placed.id, state: "PaymentSettled" },
      TransitionSchema
    );

    if (settled.transitionOrderToState.__typename !== "Order") {
      throw new Error(settled.transitionOrderToState.message);
    }

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "vegszamla")
    );
    const vegszamla = rows.find((row) => row.kind === "vegszamla");

    expect(vegszamla?.fizmod).toBe("Utánvét");
    expect(Number(vegszamla?.amount)).toBe((await adminOrder(order.code)).totalWithTax);

    const request = agentRequests(order.code, "<vegszamla>true</vegszamla>").at(0);

    expect(request?.xml).toContain("<fizetve>true</fizetve>");
    expect(request?.xml).toContain("<fizmod>Utánvét</fizmod>");
    expect(request?.xml).toContain(
      `<elolegSzamlaszam>${eloleg?.documentNumber}</elolegSzamlaszam>`
    );
  });
});

describe("The bank-transfer switch", () => {
  it("issues the unpaid díjbekérő when the buyer switches the pending order to bank transfer", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    await run(shopper.client, INTENT_QUERY, { orderCode: order.code }, IntentSchema);

    const SWITCH_MUTATION = `mutation($orderCode: String!) { switchPendingOrderToBankTransfer(orderCode: $orderCode) }`;

    await run(
      shopper.client,
      SWITCH_MUTATION,
      { orderCode: order.code },
      z.object({ switchPendingOrderToBankTransfer: z.string() })
    );

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );
    const issued = rows.find((row) => row.kind === "dijbekero");

    expect(issued?.fizmod).toBe("Átutalás");

    const request = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0);

    expect(request?.xml).not.toContain("<fizetve>true</fizetve>");
    expect(request?.xml).toContain("<fizmod>Átutalás</fizmod>");
    expect(request?.xml).toContain(
      `<fizetesiHataridoDatum>${deadlineIn(8, new Date())}</fizetesiHataridoDatum>`
    );
    // The full-prepay díjbekérő demands the whole order: the line total rides
    // the order (szalag + shipping), not a bare deposit line.
    expect(request?.xml).toContain("<bruttoErtek>2500</bruttoErtek>");
  });
});

describe("The document's language", () => {
  it("records the placement's language on the order and issues its document in it (szamlaNyelve en)", async () => {
    const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer", "en");

    expect(order.customFields.languageCode).toBe("en");

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );

    const request = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0);

    expect(request?.xml).toContain("<szamlaNyelve>en</szamlaNyelve>");
  });

  it("keeps a Hungarian order's document Hungarian (szamlaNyelve hu)", async () => {
    const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer");

    expect(order.customFields.languageCode).toBe("hu");

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );

    const request = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0);

    expect(request?.xml).toContain("<szamlaNyelve>hu</szamlaNyelve>");
  });

  it("words a Slovak order's document and every line we send in Slovak", async () => {
    await nameProductInSlovak("int-szalag", "Stuha");

    const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer", "sk");

    expect(order.customFields.languageCode).toBe("sk");

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );

    const xml = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0)?.xml;

    expect(xml).toContain("<szamlaNyelve>sk</szamlaNyelve>");
    expect(xml).toContain("<megnevezes>Stuha</megnevezes>");
    expect(xml).toContain("<megnevezes>Doprava</megnevezes>");
    expect(xml).toContain("<mennyisegiEgyseg>ks</mennyisegiEgyseg>");
    expect(xml).not.toContain("<mennyisegiEgyseg>db</mennyisegiEgyseg>");
  });
});

const VariantNamesSchema = z.object({
  product: z.object({
    variants: z.array(
      z.object({
        translations: z.array(z.object({ languageCode: z.string(), name: z.string() })),
      })
    ),
  }),
});

/** Names the product in Slovak and waits until the definition sync names its variant too. */
async function nameProductInSlovak(sku: ProductId, name: string): Promise<void> {
  const id = String(catalog.nativeIds.get(sku));

  await run(
    server.admin,
    `mutation($input: SetTranslationInput!) { setTranslation(input: $input) }`,
    {
      input: {
        entityType: "product",
        entityKey: id,
        field: "name",
        languageCode: "sk",
        value: name,
      },
    },
    z.object({ setTranslation: z.boolean() })
  );

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { product } = await run(
      server.admin,
      `query($id: ID!) { product(id: $id) { variants { translations { languageCode name } } } }`,
      { id },
      VariantNamesSchema
    );

    const named = product.variants.every((variant) =>
      variant.translations.some(
        (translation) => translation.languageCode === "sk" && translation.name === name
      )
    );

    if (named) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`the ${sku} variant never took its Slovak name`);
}

describe("The fresh Átutalás placement", () => {
  it("publishes the demand exactly once per placement", async () => {
    const demanded: string[] = [];
    const subscription = server.app
      .get(EventBus)
      .ofType(OrderDemandChosenEvent)
      .subscribe((event) => demanded.push(event.orderCode));

    try {
      const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer");

      await waitForIssued(server, order.code, (current) =>
        current.some((row) => row.kind === "dijbekero")
      );

      expect(demanded.filter((code) => code === order.code)).toHaveLength(1);
    } finally {
      subscription.unsubscribe();
    }
  });

  it("issues the unpaid díjbekérő when the choice rides the placement", async () => {
    const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer");

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );
    const issued = rows.find((row) => row.kind === "dijbekero");

    expect(issued?.fizmod).toBe("Átutalás");

    const request = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0);

    expect(request?.xml).toContain("<fizmod>Átutalás</fizmod>");
    expect(request?.xml).not.toContain("<fizetve>true</fizetve>");
    expect(request?.xml).toContain(
      `<fizetesiHataridoDatum>${deadlineIn(8, new Date())}</fizetesiHataridoDatum>`
    );
    // The full-prepay demand is the whole order: the szalag line (6 000) and
    // the shipping line (2 500) both ride the díjbekérő.
    expect(request?.xml).toContain("<bruttoErtek>6000</bruttoErtek>");
    expect(request?.xml).toContain("<bruttoErtek>2500</bruttoErtek>");
  });

  it("issues the deposit díjbekérő on a deferred variant", async () => {
    const { order } = await placedOrderWithChoice("gls-utanvet", "bank-transfer");

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );

    const request = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0);

    // The COD demand is the 6 000 Ft deposit alone — a bare deposit line, not
    // the order's lines (the remainder is collected physically at handover,
    // so the order's 6 000 szalag + 3 500 shipping must not appear).
    expect(request?.xml).toContain("<bruttoErtek>6000</bruttoErtek>");
    expect(request?.xml).not.toContain("<bruttoErtek>3500</bruttoErtek>");
  });

  it("fires no demand when the buyer chose Barion", async () => {
    const { order } = await placedOrderWithChoice("gls-elore-utalas", "barion");

    await new Promise((resolve) => setTimeout(resolve, 2000));

    const rows = await documents.find({ where: { orderCode: order.code } });

    expect(rows).toHaveLength(0);
  });
});

describe("A set-discounted order's documents", () => {
  it("total the order exactly: the set discount rides the document lines", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, szalag(300));
    await addLine(shopper, kendo());
    await setCustomer(shopper);
    await setAddress(shopper);
    await chooseShipping(shopper, "gls-elore-utalas");
    await setOrderNotes(shopper, {
      message: "",
      termsAccepted: true,
      paymentChoice: "bank-transfer",
    });

    const placed = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in placed)) {
      throw new Error(JSON.stringify(placed.refusal));
    }

    const order = await adminOrder(placed.order.code);

    // Sanity: the Olcsó szett discount applies (6 000 + 400 − 5 000 + 2 500).
    expect(order.totalWithTax).toBe(3900);

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );

    const request = agentRequests(order.code, "<dijbekero>true</dijbekero>").at(0);
    const grossTotal = [...(request?.xml ?? "").matchAll(/<bruttoErtek>(-?\d+)<\/bruttoErtek>/g)]
      .map((match) => Number(match[1]))
      .reduce((sum, gross) => sum + gross, 0);

    expect(grossTotal).toBe(order.totalWithTax);
  });
});

async function depositDocument(code: string): Promise<string> {
  const placed = await adminOrder(code);

  await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);
  await waitForIssued(server, code, (current) =>
    current.some((row) => row.kind === "elolegszamla")
  );

  return agentRequests(code, "<elolegszamla>true</elolegszamla>").at(0)?.xml ?? "";
}

describe("The VAT mode on the documents", () => {
  it("issues 27% for orders placed after the switch, while an order placed before keeps AAM", async () => {
    const { order: before } = await placedOrder("gls-utanvet");

    await setChannelVatMode(server, "standard");

    try {
      const { order: after } = await placedOrder("gls-utanvet");

      expect(await depositDocument(after.code)).toContain("<afakulcs>27</afakulcs>");

      const earlier = await depositDocument(before.code);

      expect(earlier).toContain("<afakulcs>AAM</afakulcs>");
      expect(earlier).not.toContain("<afakulcs>27</afakulcs>");
    } finally {
      await setChannelVatMode(server, "aam");
    }
  });
});

describe("The díjbekérő's withdrawal", () => {
  const SWITCH = `mutation($orderCode: String!) { switchPendingOrderToBankTransfer(orderCode: $orderCode) }`;

  async function issuedDijbekero(code: string): Promise<IssuedDocument> {
    const rows = await waitForIssued(server, code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );
    const dijbekero = rows.find((row) => row.kind === "dijbekero");

    if (dijbekero === undefined) {
      throw new Error(`order ${code} has no díjbekérő`);
    }

    return dijbekero;
  }

  it("deletes a cancelled order's díjbekérő in Számlázz.hu and tells the owner", async () => {
    const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer");
    const dijbekero = await issuedDijbekero(order.code);
    const placed = await adminOrder(order.code);

    await run(
      server.admin,
      `mutation($id: ID!) { cancelOrder(input: { orderId: $id }) { __typename } }`,
      { id: placed.id },
      z.unknown()
    );

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero" && row.withdrawnAt !== null)
    );

    expect(rows.find((row) => row.kind === "dijbekero")?.withdrawnAt).toBeInstanceOf(Date);
    expect(agent.deletions.map((request) => request.documentNumber)).toContain(
      dijbekero.documentNumber
    );
    expect(
      await waitForOwnerNote(placed.id, `${dijbekero.documentNumber} díjbekérőt a rendszer törölte`)
    ).toBeDefined();
  });

  it("deletes the díjbekérő when the buyer pays by card after switching to transfer", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");
    const intent = await run(shopper.client, INTENT_QUERY, { orderCode: order.code }, IntentSchema);

    await run(
      shopper.client,
      SWITCH,
      { orderCode: order.code },
      z.object({ switchPendingOrderToBankTransfer: z.string() })
    );

    const dijbekero = await issuedDijbekero(order.code);

    barion.setStatus(intent.createBarionPaymentIntent.paymentId, "Succeeded", [
      {
        transactionId: "tx-switched",
        posTransactionId: "pos-tx-switched",
        total: order.totalWithTax,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);
    await fetch(
      `${apiBaseUrl()}/payments/barion/callback?paymentId=${intent.createBarionPaymentIntent.paymentId}`,
      { method: "POST" }
    );
    await waitForState(order.code, "PaymentSettled");

    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero" && row.withdrawnAt !== null)
    );

    expect(agent.deletions.map((request) => request.documentNumber)).toContain(
      dijbekero.documentNumber
    );
  });

  it("keeps a díjbekérő the transfer paid", async () => {
    const { order } = await placedOrderWithChoice("gls-utanvet", "bank-transfer");
    const dijbekero = await issuedDijbekero(order.code);
    const placed = await adminOrder(order.code);

    await run(server.admin, DEPOSIT_MUTATION, { orderId: placed.id }, LifecycleSchema);
    await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "elolegszamla")
    );
    // The withdrawal rides its own queue: give it the time a deletion took above.
    await new Promise((resolve) => setTimeout(resolve, 2000));

    const rows = await documents.find({ where: { orderCode: order.code, kind: "dijbekero" } });

    expect(rows.map((row) => row.withdrawnAt)).toEqual([null]);
    expect(agent.deletions.map((request) => request.documentNumber)).not.toContain(
      dijbekero.documentNumber
    );
  });
});

/** The order's owner notes polled until one contains `fragment` — a note
 * lands in a later worker step than the document row the callers wait on. */
async function waitForOwnerNote(orderId: string, fragment: string): Promise<string> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const match = (await privateNotes(orderId)).find((note) => note.includes(fragment));

    if (match !== undefined) {
      return match;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`The owner note containing "${fragment}" did not land in time.`);
}

/** The owner-only notes on the order's history. */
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
    .map((item) => String(item.data["note"]));
}

const OWNER_EMAIL = "rendeles@babasarok.test";

describe("The invoice's buyer", () => {
  it("is a pickup order's billing address, the buyer's only address", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, szalag(150));
    await setCustomer(shopper);
    await run(
      shopper.client,
      `mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { ... on Order { code } } }`,
      {
        input: {
          fullName: "Kovács Béla",
          phoneNumber: "+36301234567",
          streetLine1: "",
          postalCode: "",
          city: "",
          countryCode: "HU",
        },
      },
      z.unknown()
    );
    await chooseShipping(shopper, "szemelyes");
    await setBillingAddress(shopper, "", "Kovács Anna", OTHER_BILLING_ADDRESS);
    await setOrderNotes(shopper, { message: "", termsAccepted: true, paymentChoice: "barion" });

    const result = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in result)) {
      throw new Error(JSON.stringify(result.refusal));
    }

    await settleBarion(shopper, result.order, result.order.totalWithTax);
    await waitForIssued(server, result.order.code, (rows) =>
      rows.some((row) => row.kind === "szamla")
    );

    const xml = agentRequests(result.order.code, "<fizetve>true</fizetve>").at(0)?.xml ?? "";

    expect(xml).toContain("<nev>Kovács Anna</nev>");
    expect(xml).toContain(`<irsz>${OTHER_BILLING_ADDRESS.postalCode}</irsz>`);
    expect(xml).toContain(`<telepules>${OTHER_BILLING_ADDRESS.city}</telepules>`);
  });
});

describe("A document Számlázz.hu refuses", () => {
  it("tells the owner when Számlázz.hu refuses the document", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    agent.stageFailure({
      ok: false,
      errorCode: 7,
      message: "Hiányzó adat: vevő címe (település)",
    });
    await settleBarion(shopper, order, order.totalWithTax);

    const placed = await adminOrder(order.code);

    const emails = await emailsFor(order.code, 3);
    const alert = emails.find((email) => email.subject.startsWith("Számlázz.hu-figyelmeztetés"));

    expect(alert?.recipient).toBe(OWNER_EMAIL);
    expect(emailText(alert?.body ?? "")).toContain("Hiányzó adat: vevő címe (település)");
    expect(
      await waitForOwnerNote(placed.id, "A Számlázz.hu elutasította a(z) számla kiállítását")
    ).toBe(
      "A Számlázz.hu elutasította a(z) számla kiállítását: Hiányzó adat: vevő címe (település) (hibakód 7). A művelet nem történt meg."
    );
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });

  it("retries a document Számlázz.hu asks to send again later, and issues it", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    agent.stageFailure({
      ok: false,
      errorCode: 167,
      message: "Teszt fiók számla darabszám túllépés.",
    });
    await settleBarion(shopper, order, order.totalWithTax);
    await waitForIssued(server, order.code, (rows) => rows.some((row) => row.kind === "szamla"));

    expect(agentRequests(order.code, "<fizetve>true</fizetve>")).toHaveLength(2);
    expect(await privateNotes((await adminOrder(order.code)).id)).not.toContainEqual(
      expect.stringContaining("elutasította")
    );
  });

  it("stops after five attempts and tells the owner", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      agent.stageFailure({ ok: false, errorCode: 1, message: "Rendszerkarbantartás" });
    }

    await settleBarion(shopper, order, order.totalWithTax);

    const emails = await emailsFor(order.code, 3);
    const alert = emails.find((email) => email.subject.startsWith("Számlázz.hu-figyelmeztetés"));

    expect(emailText(alert?.body ?? "")).toContain("Többszöri próbálkozás után sem sikerült");
    expect(agentRequests(order.code, "<fizetve>true</fizetve>")).toHaveLength(5);
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });

  it("retries a network error and issues the document without alerting the owner", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    agent.stageError(new TypeError("fetch failed"));
    await settleBarion(shopper, order, order.totalWithTax);
    await waitForIssued(server, order.code, (rows) => rows.some((row) => row.kind === "szamla"));

    expect(agentRequests(order.code, "<fizetve>true</fizetve>")).toHaveLength(2);
    expect(await privateNotes((await adminOrder(order.code)).id)).not.toContainEqual(
      expect.stringContaining("Számlázz.hu")
    );
  });

  it("stops after five network errors and tells the owner", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      agent.stageError(new TypeError("fetch failed"));
    }

    await settleBarion(shopper, order, order.totalWithTax);

    const placed = await adminOrder(order.code);
    const emails = await emailsFor(order.code, 3);
    const alert = emails.find((email) => email.subject.startsWith("Számlázz.hu-figyelmeztetés"));

    expect(alert?.recipient).toBe(OWNER_EMAIL);
    expect(emailText(alert?.body ?? "")).toContain("fetch failed");
    expect(
      await waitForOwnerNote(placed.id, "A Számlázz.hu többszöri próbálkozás után sem válaszolt")
    ).toContain("fetch failed");
    expect(agentRequests(order.code, "<fizetve>true</fizetve>")).toHaveLength(5);
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });

  it("recovers the existing document on duplicate order-number error 152", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    agent.stageFailure({
      ok: false,
      errorCode: 152,
      message: `Már létező rendelésszám: ${order.code}.`,
    });
    agent.stageQuery(order.code, {
      ok: true,
      state: {
        documentNumber: "INT-2026-999",
        tipus: "SZ",
        currencyCode: "HUF",
        gross: order.totalWithTax,
        payments: [],
      },
    });

    await settleBarion(shopper, order, order.totalWithTax);
    await waitForIssued(server, order.code, (rows) =>
      rows.some((row) => row.kind === "szamla" && row.documentNumber === "INT-2026-999")
    );

    expect(await privateNotes((await adminOrder(order.code)).id)).not.toContainEqual(
      expect.stringContaining("elutasította")
    );
  });

  it("reports a refusal on error 71 when the queried document is a different type", async () => {
    const { shopper, order } = await placedOrder("gls-elore-utalas");

    agent.stageFailure({
      ok: false,
      errorCode: 71,
      message: "Már létező rendelésszám.",
    });
    agent.stageQuery(order.code, {
      ok: true,
      state: {
        documentNumber: "D-INT-2026-1",
        tipus: "D",
        currencyCode: "HUF",
        gross: order.totalWithTax,
        payments: [],
      },
    });

    await settleBarion(shopper, order, order.totalWithTax);

    const placed = await adminOrder(order.code);
    const emails = await emailsFor(order.code, 3);
    const alert = emails.find((email) => email.subject.startsWith("Számlázz.hu-figyelmeztetés"));

    expect(alert?.recipient).toBe(OWNER_EMAIL);
    expect(
      await waitForOwnerNote(placed.id, "A Számlázz.hu elutasította a(z) számla kiállítását")
    ).toContain("hibakód 71");
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });
});

describe("Skipping invoice issuance on manual payments", () => {
  it("skips számla issuance on a manual payment with metadata.skipInvoice", async () => {
    const { order } = await placedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    const settled = await run(
      server.admin,
      REMAINDER_MUTATION,
      {
        input: {
          orderId: placed.id,
          method: "bank-transfer",
          transactionId: "LEGACY-INV-213",
          metadata: { skipInvoice: true },
        },
      },
      RemainderSchema
    );

    expect(settled.addManualPaymentToOrder).toEqual({
      __typename: "Order",
      state: "PaymentSettled",
    });

    expect(
      await waitForOwnerNote(placed.id, "A(z) számla kiállítása kihagyva (kézi fizetés).")
    ).toBeDefined();
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });

  it("skips számla issuance when settling a deposit-branch order manually with metadata.skipInvoice", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    const settled = await run(
      server.admin,
      REMAINDER_MUTATION,
      {
        input: {
          orderId: placed.id,
          method: "bank-transfer",
          transactionId: "LEGACY-COD-213",
          metadata: { skipInvoice: true },
        },
      },
      RemainderSchema
    );

    expect(settled.addManualPaymentToOrder).toEqual({
      __typename: "Order",
      state: "PaymentSettled",
    });

    expect(
      await waitForOwnerNote(placed.id, "A(z) számla kiállítása kihagyva (kézi fizetés).")
    ).toBeDefined();
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });

  it("skips előlegszámla issuance when recordDepositPayment runs with skipInvoice", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    const recorded = await run(
      server.admin,
      DEPOSIT_MUTATION,
      {
        orderId: placed.id,
        transactionId: "LEGACY-DEP-213",
        skipInvoice: true,
      },
      LifecycleSchema
    );

    expect(recorded.recordDepositPayment?.state).toBe("DepositPaid");
    expect(
      await waitForOwnerNote(placed.id, "A(z) előlegszámla kiállítása kihagyva (kézi fizetés).")
    ).toBeDefined();
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });
});

const MODIFY_ORDER_MUTATION = `mutation($input: ModifyOrderInput!) {
  modifyOrder(input: $input) {
    __typename
    ... on Order { id totalWithTax }
    ... on ErrorResult { message }
  }
}`;

const ModifyOrderSchema = z.object({
  modifyOrder: z.object({
    __typename: z.string(),
    id: z.string().optional(),
    totalWithTax: z.number().optional(),
    message: z.string().optional(),
  }),
});

const ADMIN_ORDER_LINES_QUERY = `query($id: ID!) {
  order(id: $id) {
    id
    code
    totalWithTax
    lines { id quantity }
  }
}`;

const AdminOrderLinesSchema = z.object({
  order: z.object({
    id: z.string(),
    code: z.string(),
    totalWithTax: z.number(),
    lines: z.array(z.object({ id: z.string(), quantity: z.number() })),
  }),
});

describe("Modifying an unpaid bank-transfer order", () => {
  it("withdraws the stale díjbekérő, issues a fresh one for the new total, and re-sends the transfer email", async () => {
    await setChannelBankAccount(server, OWNER_ACCOUNT);

    try {
      const shopper = newShopper(server);

      await addLine(shopper, { ...szalag(150), quantity: 2 });
      await setCustomer(shopper);
      await setAddress(shopper);
      await chooseShipping(shopper, "gls-elore-utalas");
      await setOrderNotes(shopper, {
        message: "",
        termsAccepted: true,
        paymentChoice: "bank-transfer",
      });

      const placedResult = await transitionTo(shopper, "ArrangingPayment");

      if (!("order" in placedResult)) {
        throw new Error(JSON.stringify(placedResult.refusal));
      }

      const order = placedResult.order;
      const firstDijbekero = (
        await waitForIssued(server, order.code, (rows) =>
          rows.some((row) => row.kind === "dijbekero")
        )
      ).find((row) => row.kind === "dijbekero");

      if (firstDijbekero === undefined) {
        throw new Error("Expected initial díjbekérő to be issued.");
      }

      const placed = await adminOrder(order.code);
      const before = await run(
        server.admin,
        ADMIN_ORDER_LINES_QUERY,
        { id: placed.id },
        AdminOrderLinesSchema
      );

      const entering = await run(
        server.admin,
        ADMIN_TRANSITION,
        { id: placed.id, state: "Modifying" },
        TransitionSchema
      );

      expect(entering.transitionOrderToState).toEqual({ __typename: "Order", state: "Modifying" });

      const firstLine = before.order.lines[0];

      if (firstLine === undefined) {
        throw new Error("Expected at least one order line.");
      }

      const modified = await run(
        server.admin,
        MODIFY_ORDER_MUTATION,
        {
          input: {
            orderId: placed.id,
            dryRun: false,
            adjustOrderLines: [{ orderLineId: firstLine.id, quantity: 1 }],
          },
        },
        ModifyOrderSchema
      );

      expect(modified.modifyOrder.__typename).toBe("Order");
      const newTotal = modified.modifyOrder.totalWithTax ?? 0;
      expect(newTotal).toBeLessThan(before.order.totalWithTax);

      const exiting = await run(
        server.admin,
        ADMIN_TRANSITION,
        { id: placed.id, state: "ArrangingPayment" },
        TransitionSchema
      );

      expect(exiting.transitionOrderToState).toEqual({
        __typename: "Order",
        state: "ArrangingPayment",
      });

      const rows = await waitForIssued(
        server,
        order.code,
        (current) =>
          current.filter((row) => row.kind === "dijbekero").length === 2 &&
          current.some(
            (row) =>
              row.documentNumber === firstDijbekero.documentNumber && row.withdrawnAt !== null
          ) &&
          current.some(
            (row) =>
              row.documentNumber !== firstDijbekero.documentNumber && row.withdrawnAt === null
          )
      );

      const freshDijbekero = rows.find(
        (row) => row.kind === "dijbekero" && row.withdrawnAt === null
      );

      expect(freshDijbekero).toBeDefined();
      expect(Number(freshDijbekero?.amount)).toBe(newTotal);
      expect(agent.deletions.map((request) => request.documentNumber)).toContain(
        firstDijbekero.documentNumber
      );

      const emails = await emailsFor(order.code, 3);
      const transferEmail = emails.find((email) =>
        email.subject.startsWith("Utalási adatok a rendelésedhez:")
      );

      expect(transferEmail).toBeDefined();
      expect(emailText(transferEmail?.body ?? "")).toContain(freshDijbekero?.documentNumber ?? "");
    } finally {
      await setChannelBankAccount(server, null);
    }
  });

  it("does not withdraw or re-issue the díjbekérő when Modifying is exited without a modification", async () => {
    const { order } = await placedOrderWithChoice("gls-elore-utalas", "bank-transfer");
    const firstDijbekero = (
      await waitForIssued(server, order.code, (rows) =>
        rows.some((row) => row.kind === "dijbekero")
      )
    ).find((row) => row.kind === "dijbekero");

    if (firstDijbekero === undefined) {
      throw new Error("Expected initial díjbekérő to be issued.");
    }

    const placed = await adminOrder(order.code);

    await run(
      server.admin,
      ADMIN_TRANSITION,
      { id: placed.id, state: "Modifying" },
      TransitionSchema
    );
    await run(
      server.admin,
      ADMIN_TRANSITION,
      { id: placed.id, state: "ArrangingPayment" },
      TransitionSchema
    );

    await new Promise((resolve) => setTimeout(resolve, 1500));

    const rows = await documents.find({ where: { orderCode: order.code, kind: "dijbekero" } });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.documentNumber).toBe(firstDijbekero.documentNumber);
    expect(rows[0]?.withdrawnAt).toBeNull();
    expect(agent.deletions.map((request) => request.documentNumber)).not.toContain(
      firstDijbekero.documentNumber
    );
  });
});

describe("Post-vegszamla deposit refund", () => {
  const REFUND_ORDER_MUTATION = `mutation($input: RefundOrderInput!) {
    refundOrder(input: $input) {
      __typename
      ... on Refund { id state }
      ... on ErrorResult { message }
    }
  }`;

  const SETTLE_REFUND_MUTATION = `mutation($input: SettleRefundInput!) {
    settleRefund(input: $input) {
      __typename
      ... on Refund { id state }
      ... on ErrorResult { message }
    }
  }`;

  const ORDER_PAYMENTS_QUERY = `query($id: ID!) {
    order(id: $id) {
      payments { id method state amount metadata }
    }
  }`;

  it("routes a deposit refund to the vegszamla once vegszamla is issued", async () => {
    const { order } = await placedOrder("gls-utanvet");
    const placed = await adminOrder(order.code);

    const depositResult = await run(
      server.admin,
      DEPOSIT_MUTATION,
      { orderId: placed.id, transactionId: "DEP-POST-VEG-1" },
      LifecycleSchema
    );

    expect(depositResult.recordDepositPayment?.state).toBe("DepositPaid");

    await waitForIssued(server, order.code, (rows) =>
      rows.some((row) => row.kind === "elolegszamla")
    );

    await run(
      server.admin,
      ADMIN_TRANSITION,
      { id: placed.id, state: "ArrangingAdditionalPayment" },
      TransitionSchema
    );
    await run(
      server.admin,
      REMAINDER_MUTATION,
      { input: { orderId: placed.id, method: "bank-transfer", metadata: { role: "remainder" } } },
      RemainderSchema
    );
    await run(
      server.admin,
      ADMIN_TRANSITION,
      { id: placed.id, state: "PaymentSettled" },
      TransitionSchema
    );

    const settledDocs = await waitForIssued(server, order.code, (rows) =>
      rows.some((row) => row.kind === "vegszamla")
    );
    const vegszamla = settledDocs.find((row) => row.kind === "vegszamla");

    if (vegszamla === undefined) {
      throw new Error("Expected vegszamla to be issued.");
    }

    const paymentsData = await run(
      server.admin,
      ORDER_PAYMENTS_QUERY,
      { id: placed.id },
      z.object({
        order: z.object({
          payments: z.array(
            z.object({
              id: z.string(),
              method: z.string(),
              state: z.string(),
              amount: z.number(),
              metadata: z.record(z.string(), z.unknown()),
            })
          ),
        }),
      })
    );
    const depositPayment = paymentsData.order.payments.find(
      (payment) => payment.metadata["role"] === "deposit"
    );

    if (depositPayment === undefined) {
      throw new Error("Expected deposit payment on order.");
    }

    const refunded = await run(
      server.admin,
      REFUND_ORDER_MUTATION,
      {
        input: {
          paymentId: depositPayment.id,
          amount: depositPayment.amount,
          reason: "Visszaküldés",
        },
      },
      z.object({
        refundOrder: z.object({
          __typename: z.string(),
          id: z.string().optional(),
          state: z.string().optional(),
        }),
      })
    );

    expect(refunded.refundOrder.__typename).toBe("Refund");

    const settledRefund = await run(
      server.admin,
      SETTLE_REFUND_MUTATION,
      { input: { id: refunded.refundOrder.id, transactionId: "REF-DEP-1" } },
      z.object({
        settleRefund: z.object({
          __typename: z.string(),
          state: z.string().optional(),
        }),
      })
    );

    expect(settledRefund.settleRefund.state).toBe("Settled");

    const afterRefund = await waitForIssued(server, order.code, (rows) =>
      rows.some((row) => row.kind === "helyesbito")
    );
    const correction = agentRequests(order.code, "<helyesbitoszamla>true</helyesbitoszamla>").at(0);

    expect(afterRefund.some((row) => row.kind === "storno")).toBe(false);
    expect(correction?.xml).toContain(
      `<helyesbitettSzamlaszam>${vegszamla.documentNumber}</helyesbitettSzamlaszam>`
    );
  });
});

describe("Unknown payment method on invoicing", () => {
  it("flags the order with a private note and SzamlazzFlagEvent email instead of silently aborting", async () => {
    const { order } = await placedOrder("gls-elore-utalas");
    const placed = await adminOrder(order.code);

    const settled = await run(
      server.admin,
      REMAINDER_MUTATION,
      {
        input: {
          orderId: placed.id,
          method: "unknown-method",
          transactionId: "MANUAL-UNKNOWN-1",
          metadata: {},
        },
      },
      RemainderSchema
    );

    expect(settled.addManualPaymentToOrder).toEqual({
      __typename: "Order",
      state: "PaymentSettled",
    });

    const emails = await emailsFor(order.code, 3);
    const alert = emails.find((email) => email.subject.startsWith("Számlázz.hu-figyelmeztetés"));

    expect(alert?.recipient).toBe(OWNER_EMAIL);
    expect(emailText(alert?.body ?? "")).toContain("unknown-method");
    expect(
      await waitForOwnerNote(placed.id, "fizetési módja nem ismert (unknown-method)")
    ).toContain("manuális intézkedés szükséges");
    expect(await documents.find({ where: { orderCode: order.code } })).toEqual([]);
  });
});
