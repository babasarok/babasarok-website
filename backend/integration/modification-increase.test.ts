/**
 * Seam: the lifted modification price guard + modification settlement
 * (backend/src/plugins/order-lifecycle/, backend/src/order-state-process.ts)
 * vs. the Barion deficit payment (backend/src/plugins/barion/). An order
 * modification may now RAISE the total: the unpaid order returns to
 * `ArrangingPayment` and the next gateway intent charges the updated total;
 * a settled prepaid order exits into `ArrangingAdditionalPayment` and the
 * deficit is paid from the customer order page (intent for the outstanding
 * deficit, authorized by the emailed link's token); a COD order's increase
 * needs no new online payment — the larger remainder joins the COD
 * collection at delivery. A live GLS label still refuses every modification.
 */
import { ChannelService, RequestContextService } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { FakeGlsClient } from "../dist/plugins/gls/fake-gls-client";
import { GLS_CLIENT, GlsService } from "../dist/plugins/gls/gls.service";
import { paymentLinkToken } from "../src/plugins/barion/payment-link";
import { STOREFRONTS } from "../src/shared/storefront";
import { seedEurReadyMade, placedEurOrder } from "./eur-storefront";
import { seedCatalog } from "./fixtures";
import {
  GLS_SENDER,
  fulfill,
  placeOrder,
  recordBankTransfer,
  recordDeposit,
  setSender,
  transitionOrder,
  type Placed,
} from "./gls-flow";
import { paymentsOf, postCallback, waitFor } from "./barion-flow";
import { run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";

let server: IntegrationServer;
let gls: FakeGlsClient;
let barion: FakeBarionClient;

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

/** Sets line quantities; `dryRun` is the dashboard's preview. */
async function modify(
  order: Placed,
  adjustOrderLines: { orderLineId: string; quantity: number }[],
  dryRun: boolean
): Promise<unknown> {
  return run(
    server.admin,
    MODIFY,
    { input: { orderId: order.id, dryRun, adjustOrderLines } },
    ModifyResult
  ).catch((e: unknown) => e);
}

/** The order's line holding `quantity` units (the API returns lines in no fixed order). */
function lineWith(order: Placed, quantity: number): string {
  const line = order.lines.find((candidate) => candidate.quantity === quantity);

  if (line === undefined) {
    throw new Error(`the order has no line of quantity ${String(quantity)}`);
  }

  return line.id;
}

function linkToken(orderCode: string): string {
  const secret = process.env.TOKEN_SECRET;

  if (secret === undefined) {
    throw new Error("the integration env must carry TOKEN_SECRET");
  }

  return paymentLinkToken(secret, orderCode);
}

const LINK_INTENT = `mutation($orderCode: String!, $token: String) {
  createBarionPaymentIntent(orderCode: $orderCode, token: $token) { paymentId gatewayUrl }
}`;

const LINK_STATUS = `query($code: String!, $token: String) {
  barionPaymentStatus(orderCode: $code, token: $token) { paymentId status currencyCode bankTransfer }
}`;

const LinkStatusSchema = z.object({
  barionPaymentStatus: z.object({
    paymentId: z.string().nullable(),
    status: z.string(),
    currencyCode: z.string().nullable(),
    bankTransfer: z.boolean().nullable(),
  }),
});

const PlacedSchema = z.object({
  id: z.string(),
  code: z.string(),
  totalWithTax: z.number(),
  lines: z.array(z.object({ id: z.string(), quantity: z.number() })),
});

/** The order's admin-side view: the shop-API order carries no id or line ids. */
async function adminOrder(code: string): Promise<Placed> {
  const data = await run(
    server.supersetAdmin,
    `query($code: String!) {
      orders(options: { filter: { code: { eq: $code } } }) { items { id code totalWithTax lines { id quantity } } }
    }`,
    { code },
    z.object({ orders: z.object({ items: z.tuple([PlacedSchema]) }) })
  );

  return data.orders.items[0];
}

/**
 * Saves a raising modification (a dry run and a save, as the dashboard does)
 * and checks that both report the same raised total.
 */
async function raiseAndReportTotal(
  order: Placed,
  quantity: number
): Promise<{ previewTotal: number; savedTotal: number }> {
  const raised = [{ orderLineId: lineWith(order, quantity - 1), quantity }];
  const preview = await modify(order, raised, true);
  const saved = await modify(order, raised, false);

  expect(preview).toMatchObject({ modifyOrder: { __typename: "Order" } });
  expect(saved).toMatchObject({ modifyOrder: { __typename: "Order" } });

  const current = (await adminOrder(order.code)).totalWithTax;

  expect(current).toBeGreaterThan(order.totalWithTax);

  return {
    previewTotal: z.number().parse(ModifyResult.parse(preview).modifyOrder.totalWithTax),
    savedTotal: z.number().parse(ModifyResult.parse(saved).modifyOrder.totalWithTax),
  };
}

async function pollGls(): Promise<void> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(GlsService).pollStatuses(ctx);
}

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

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await setSender(server, GLS_SENDER);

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

describe("an order modification that raises the total", () => {
  it("passes the preview and the save where the old guard refused, and leaves the order in Modifying", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");

    const { previewTotal, savedTotal } = await raiseAndReportTotal(order, 3);

    expect(previewTotal).toBe(savedTotal);
    expect(await transitionOrder(server, order, "ArrangingPayment")).toBe("ArrangingPayment");
  });

  it("returns the unpaid order to ArrangingPayment and the next gateway intent charges the updated total", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    await transitionOrder(server, order, "Modifying");
    await raiseAndReportTotal(order, 3);
    await expect(transitionOrder(server, order, "ArrangingAdditionalPayment")).rejects.toThrow(
      "transition to ArrangingAdditionalPayment refused"
    );
    expect(await transitionOrder(server, order, "ArrangingPayment")).toBe("ArrangingPayment");

    const raised = (await adminOrder(order.code)).totalWithTax;
    const intent = await run(
      server.newShopSession(),
      LINK_INTENT,
      { orderCode: order.code, token: linkToken(order.code) },
      z.object({
        createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
      })
    );

    const started = barion.requestsFor(order.code).at(-1);

    expect(started?.total).toBe(raised);
    expect(intent.createBarionPaymentIntent.paymentId).toBeTruthy();
  });
});

describe("a live GLS label", () => {
  it("still refuses the modification at the preview and the save, raise or not", async () => {
    const order = await placeOrder(server, "gls-utanvet", [szalag(120, 2), szalag(150)]);

    expect(await recordDeposit(server, order)).toBe("DepositPaid");

    const fulfillment = await fulfill(server, order);

    if (!("trackingCode" in fulfillment)) {
      throw new Error(`Expected Fulfillment, got ${fulfillment.__typename}`);
    }

    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");

    for (const dryRun of [true, false]) {
      const refused = await modify(
        order,
        [{ orderLineId: lineWith(order, 2), quantity: 3 }],
        dryRun
      );

      expect(refused).toBeInstanceOf(Error);
      expect((refused as Error).message).toContain("élő GLS-címke");
    }
  });
});

describe("a settled prepaid order's increase", () => {
  it("exits to ArrangingAdditionalPayment, and the deficit intent authorized by the link token settles the order", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    await recordBankTransfer(server, order);
    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");
    await raiseAndReportTotal(order, 3);
    expect(await transitionOrder(server, order, "ArrangingAdditionalPayment")).toBe(
      "ArrangingAdditionalPayment"
    );

    const deficit = (await adminOrder(order.code)).totalWithTax - order.totalWithTax;

    const intent = await run(
      server.newShopSession(),
      LINK_INTENT,
      { orderCode: order.code, token: linkToken(order.code) },
      z.object({
        createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
      })
    );

    const status = await run(
      server.newShopSession(),
      LINK_STATUS,
      { code: order.code, token: linkToken(order.code) },
      LinkStatusSchema
    );

    expect(status.barionPaymentStatus.bankTransfer).toBe(true);

    const started = barion.requestsFor(order.code).at(-1);

    expect(started?.total).toBe(deficit);
    expect(started?.items).toHaveLength(1);
    expect(started?.items[0]?.name).toContain(order.code);

    await succeed(intent.createBarionPaymentIntent.paymentId, deficit);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    const settled = await paymentsOf(server, order.code);

    expect(settled.state).toBe("PaymentSettled");

    const barionPayment = settled.payments.find((payment) => payment.method === "barion");

    expect(barionPayment?.amount).toBe(deficit);
    expect(barionPayment?.state).toBe("Settled");
    expect(barionPayment?.metadata["role"]).toBe("additional");
    expect(barionPayment?.metadata["amount"]).toBe(deficit);
  });
});

describe("a COD deposit order's increase", () => {
  it("exits to DepositPaid without a new payment, and GLS delivery settles the larger remainder", async () => {
    const order = await placeOrder(server, "gls-utanvet", [szalag(120, 2), szalag(150)]);

    expect(await recordDeposit(server, order)).toBe("DepositPaid");
    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");
    await raiseAndReportTotal(order, 3);
    expect(await transitionOrder(server, order, "DepositPaid")).toBe("DepositPaid");

    const exited = await paymentsOf(server, order.code);

    expect(exited.state).toBe("DepositPaid");
    expect(exited.payments).toHaveLength(1);
    expect(exited.payments[0]?.metadata["role"]).toBe("deposit");

    const current = await adminOrder(order.code);
    const fulfillment = await fulfill(server, current);

    if (!("trackingCode" in fulfillment)) {
      throw new Error(`Expected Fulfillment, got ${JSON.stringify(fulfillment)}`);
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

    await waitFor(server, order.code, (current) => Promise.resolve(current.state === "Delivered"));

    const delivered = await paymentsOf(server, order.code);
    const raised = (await adminOrder(order.code)).totalWithTax;

    expect(
      delivered.payments.some(
        (payment) =>
          payment.method === "cod-remainder" &&
          payment.state === "Settled" &&
          payment.amount === raised - 6000
      )
    ).toBe(true);
  });
});

describe("an EUR order's deficit", () => {
  it("pays by Barion alone: no bank-transfer path appears", async () => {
    const sku = await seedEurReadyMade(server, {
      name: "M173 pótfizetés",
      slug: "m173-potfizetes",
      sku: "m173-pot-a",
      hufPrice: 15_000,
      eurPrice: 1999,
    });
    const { shopper, order } = await placedEurOrder(server, sku);
    const intent = await run(
      shopper.client,
      `mutation($orderCode: String!) { createBarionPaymentIntent(orderCode: $orderCode) { paymentId gatewayUrl } }`,
      { orderCode: order.code },
      z.object({
        createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
      })
    );

    await succeed(intent.createBarionPaymentIntent.paymentId, order.totalWithTax);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    server.admin.setChannelToken(STOREFRONTS.eur.channel.token);

    try {
      const placed = await adminOrder(order.code);

      expect(await transitionOrder(server, placed, "Modifying")).toBe("Modifying");
      expect(
        await modify(placed, [{ orderLineId: placed.lines[0]?.id ?? "", quantity: 2 }], false)
      ).toMatchObject({ modifyOrder: { __typename: "Order" } });
      expect(await transitionOrder(server, placed, "ArrangingAdditionalPayment")).toBe(
        "ArrangingAdditionalPayment"
      );
    } finally {
      server.admin.setChannelToken(STOREFRONTS.hu.channel.token);
    }

    const deficit = (await adminOrder(order.code)).totalWithTax - order.totalWithTax;
    const status = await run(
      server.newShopSession(),
      LINK_STATUS,
      { code: order.code, token: linkToken(order.code) },
      LinkStatusSchema
    );

    expect(status.barionPaymentStatus.bankTransfer).toBe(false);
    expect(status.barionPaymentStatus.currencyCode).toBe("EUR");

    const deficitIntent = await run(
      server.newShopSession(),
      LINK_INTENT,
      { orderCode: order.code, token: linkToken(order.code) },
      z.object({
        createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
      })
    );

    const started = barion.requestsFor(order.code).at(-1);

    expect(started?.total).toBeCloseTo(deficit / 100, 2);
    expect(started?.currencyCode).toBe("EUR");

    await succeed(deficitIntent.createBarionPaymentIntent.paymentId, deficit);
    await waitFor(server, order.code, (current) =>
      Promise.resolve(current.state === "PaymentSettled")
    );

    const settled = await paymentsOf(server, order.code);

    expect(settled.state).toBe("PaymentSettled");

    const barionPayments = settled.payments.filter((payment) => payment.method === "barion");

    expect(barionPayments).toHaveLength(2);
    expect(barionPayments.at(-1)?.amount).toBe(deficit);
    expect(barionPayments.at(-1)?.metadata["role"]).toBe("additional");
  });
});
