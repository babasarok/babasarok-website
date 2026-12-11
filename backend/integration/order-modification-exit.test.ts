/**
 * Seam: the lifecycle order process (backend/src/order-state-process.ts) vs.
 * Vendure's order modification. The default process lets `Modifying` exit
 * only into its own states, so an order entering it from our `DepositPaid`
 * had no way back. The way back is the state the order entered `Modifying`
 * from (its history) — never another custom state. A modification that
 * would raise the order's total is refused before anything is saved (the
 * owner cancels with a full refund and the buyer orders again instead).
 */
import { ChannelService, RequestContextService, TransactionalConnection } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";
import {
  fulfill,
  GLS_SENDER,
  placeOrder,
  recordBankTransfer,
  recordDeposit,
  setSender,
  transitionOrder,
  type Placed,
} from "./gls-flow";
import { FakeGlsClient } from "../dist/plugins/gls/fake-gls-client";
import { GLS_CLIENT, GlsService } from "../dist/plugins/gls/gls.service";
import { IssuedDocument } from "../dist/plugins/invoicing/issued-document.entity";

let server: IntegrationServer;
let gls: FakeGlsClient;

async function orderTotal(order: Placed): Promise<number> {
  const data = await run(
    server.admin,
    `query($id: ID!) { order(id: $id) { totalWithTax } }`,
    { id: order.id },
    z.object({ order: z.object({ totalWithTax: z.number() }) })
  );

  return data.order.totalWithTax;
}

async function orderStateAndPayments(order: Placed): Promise<{
  state: string;
  payments: {
    id: string;
    method: string;
    state: string;
    amount: number;
    metadata: Record<string, unknown>;
  }[];
}> {
  const data = await run(
    server.admin,
    `query($id: ID!) { order(id: $id) { state payments { id method state amount metadata } } }`,
    { id: order.id },
    z.object({
      order: z.object({
        state: z.string(),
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

  return data.order;
}

async function waitForVegszamla(orderCode: string): Promise<IssuedDocument> {
  const repo = server.app.get(TransactionalConnection).rawConnection.getRepository(IssuedDocument);
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    const row = await repo.findOne({ where: { orderCode, kind: "vegszamla" } });

    if (row !== null) {
      return row;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Timed out waiting for vegszamla on ${orderCode}`);
}

async function pollGls(): Promise<void> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(GlsService).pollStatuses(ctx);
}

/** The order process's own refusal reason (Vendure's `message` is generic). */
async function transitionRefusal(orderId: string, state: string): Promise<string | undefined> {
  const data = await run(
    server.admin,
    `mutation($orderId: ID!, $state: String!) {
      transitionOrderToState(id: $orderId, state: $state) {
        ... on OrderStateTransitionError { transitionError }
      }
    }`,
    { orderId, state },
    z.object({ transitionOrderToState: z.object({ transitionError: z.string().optional() }) })
  );

  return data.transitionOrderToState.transitionError;
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await setSender(server, GLS_SENDER);

  const client: unknown = server.app.get(GLS_CLIENT);

  if (!(client instanceof FakeGlsClient)) {
    throw new TypeError("expected FakeGlsClient in integration suite");
  }

  gls = client;
});

afterAll(async () => {
  await server.stop();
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

describe("an order modification that raises the total", () => {
  it("is refused at the preview and at the save, and the order stays as it was", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    await recordBankTransfer(server, order);
    await transitionOrder(server, order, "Modifying");

    for (const dryRun of [true, false]) {
      const refused = await modify(
        order,
        [{ orderLineId: lineWith(order, 2), quantity: 3 }],
        dryRun
      );

      expect(refused).toBeInstanceOf(Error);
      expect((refused as Error).message).toContain("nem emelheti");
    }

    expect(await transitionOrder(server, order, "PaymentSettled")).toBe("PaymentSettled");
    expect(await orderTotal(order)).toBe(order.totalWithTax);
  });

  it("lets a modification that lowers the total through", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    await recordBankTransfer(server, order);
    await transitionOrder(server, order, "Modifying");

    expect(
      await modify(order, [{ orderLineId: lineWith(order, 2), quantity: 1 }], true)
    ).toMatchObject({
      modifyOrder: { __typename: "Order" },
    });
  });
});

describe("a modification that lowers a deposit order's total", () => {
  // 2 × 120 cm + 150 cm of ribbon (2 000 Ft/m) + 3 500 Ft COD shipping = 11 300 Ft.
  async function depositPaidCodOrder(): Promise<Placed> {
    const order = await placeOrder(server, "gls-utanvet", [szalag(120, 2), szalag(150)]);

    expect(await recordDeposit(server, order)).toBe("DepositPaid");
    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");

    return order;
  }

  it("needs no refund while the paid deposit stays within the new total", async () => {
    const order = await depositPaidCodOrder();

    expect(
      await modify(order, [{ orderLineId: lineWith(order, 1), quantity: 0 }], false)
    ).toMatchObject({
      modifyOrder: { __typename: "Order", totalWithTax: 8300 },
    });
    expect(await transitionOrder(server, order, "DepositPaid")).toBe("DepositPaid");
  });

  it("still needs a refund once the new total falls below the paid deposit", async () => {
    const order = await depositPaidCodOrder();

    expect(
      await modify(
        order,
        [
          { orderLineId: lineWith(order, 2), quantity: 1 },
          { orderLineId: lineWith(order, 1), quantity: 0 },
        ],
        false
      )
    ).toMatchObject({
      modifyOrder: { __typename: "RefundPaymentIdMissingError" },
    });
  });

  it("still needs a refund on a fully paid order", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    await recordBankTransfer(server, order);
    await transitionOrder(server, order, "Modifying");

    expect(
      await modify(order, [{ orderLineId: lineWith(order, 2), quantity: 1 }], false)
    ).toMatchObject({
      modifyOrder: { __typename: "RefundPaymentIdMissingError" },
    });
  });
});

describe("leaving an order modification", () => {
  it("returns a deposit-paid order to DepositPaid", async () => {
    // Above the 6 000 Ft deposit (kendo would complete a set and zero the lines).
    const order = await placeOrder(server, "gls-utanvet", [szalag(120), szalag(150)]);

    expect(await recordDeposit(server, order)).toBe("DepositPaid");
    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");
    expect(await transitionOrder(server, order, "DepositPaid")).toBe("DepositPaid");
  });

  it("refuses DepositPaid for an order that entered the modification from PaymentSettled", async () => {
    const order = await placeOrder(server, "gls-elore-utalas");

    await recordBankTransfer(server, order);

    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");
    expect(await transitionRefusal(order.id, "DepositPaid")).toContain("amelyből indult");
    expect(await transitionOrder(server, order, "PaymentSettled")).toBe("PaymentSettled");
  });
});

describe("COD modifications, GLS delivery, auto-settlement, live label guard, and deposit refund policy", () => {
  it("completes GLS delivery and issues vegszamla after a DepositPaid COD order is down-modified", async () => {
    const order = await placeOrder(server, "gls-utanvet", [szalag(120, 2), szalag(150)]);

    expect(await recordDeposit(server, order)).toBe("DepositPaid");
    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");
    expect(
      await modify(order, [{ orderLineId: lineWith(order, 1), quantity: 0 }], false)
    ).toMatchObject({
      modifyOrder: { __typename: "Order", totalWithTax: 8300 },
    });
    expect(await transitionOrder(server, order, "DepositPaid")).toBe("DepositPaid");

    const fulfillment = await fulfill(server, order, [
      { orderLineId: lineWith(order, 2), quantity: 2 },
    ]);

    if (!("trackingCode" in fulfillment)) {
      throw new Error(`Expected Fulfillment, got ${fulfillment.__typename}`);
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

    const finalOrder = await orderStateAndPayments(order);
    const vegszamla = await waitForVegszamla(order.code);

    expect(finalOrder.state).toBe("Delivered");
    expect(
      finalOrder.payments.some(
        (payment) =>
          payment.method === "cod-remainder" &&
          payment.state === "Settled" &&
          payment.amount === 2300
      )
    ).toBe(true);
    expect(String(vegszamla.amount)).toBe("8300");
  });

  it("refuses modifyOrder while a live GLS fulfillment exists, and allows it once cancelled", async () => {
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
        [{ orderLineId: lineWith(order, 1), quantity: 0 }],
        dryRun
      );

      expect(refused).toBeInstanceOf(Error);
      expect((refused as Error).message).toContain("élő GLS-címke");
    }

    await run(
      server.admin,
      `mutation($id: ID!) {
        transitionFulfillmentToState(id: $id, state: "Cancelled") {
          __typename ... on Fulfillment { state }
        }
      }`,
      { id: fulfillment.id },
      z.object({
        transitionFulfillmentToState: z.object({
          __typename: z.string(),
          state: z.string().optional(),
        }),
      })
    );

    expect(
      await modify(order, [{ orderLineId: lineWith(order, 1), quantity: 0 }], false)
    ).toMatchObject({
      modifyOrder: { __typename: "Order", totalWithTax: 8300 },
    });
    expect(await transitionOrder(server, order, "DepositPaid")).toBe("DepositPaid");
  });

  it("immediately settles DepositPaid to PaymentSettled and fires vegszamla when down-modification leaves paid >= newTotal", async () => {
    // 125 cm ribbon (2 500 Ft) + 150 cm ribbon (3 000 Ft) + 3 500 Ft COD shipping = 9 000 Ft.
    // Removing the 150 cm ribbon lowers total to 6 000 Ft === 6 000 Ft deposit.
    const order = await placeOrder(server, "gls-utanvet", [szalag(125, 1), szalag(150, 2)]);

    expect(await recordDeposit(server, order)).toBe("DepositPaid");
    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");
    expect(
      await modify(order, [{ orderLineId: lineWith(order, 2), quantity: 0 }], false)
    ).toMatchObject({
      modifyOrder: { __typename: "Order", totalWithTax: 6000 },
    });

    expect(await transitionOrder(server, order, "DepositPaid")).toBe("PaymentSettled");

    const finalOrder = await orderStateAndPayments(order);
    const vegszamla = await waitForVegszamla(order.code);

    expect(finalOrder.state).toBe("PaymentSettled");
    expect(String(vegszamla.amount)).toBe("6000");
  });

  it("allows deposit refund on a settled/cancelled COD order", async () => {
    const delivered = await placeOrder(server, "gls-utanvet", [szalag(120, 2)]);

    expect(await recordDeposit(server, delivered)).toBe("DepositPaid");

    await transitionOrder(server, delivered, "ArrangingAdditionalPayment");
    await run(
      server.admin,
      `mutation($orderId: ID!) {
        addManualPaymentToOrder(input: { orderId: $orderId, method: "cod-remainder", metadata: { role: "remainder" } }) {
          __typename ... on Order { state }
        }
      }`,
      { orderId: delivered.id },
      z.object({ addManualPaymentToOrder: z.object({ __typename: z.string() }) })
    );
    expect(await transitionOrder(server, delivered, "PaymentSettled")).toBe("PaymentSettled");

    await run(
      server.admin,
      `mutation($orderId: ID!) {
        cancelOrder(input: { orderId: $orderId, cancelShipping: true }) {
          __typename ... on Order { state }
        }
      }`,
      { orderId: delivered.id },
      z.object({ cancelOrder: z.object({ __typename: z.string() }) })
    );

    const deliveredPayments = (await orderStateAndPayments(delivered)).payments;
    const deliveredDeposit = deliveredPayments.find((p) => p.metadata["role"] === "deposit");

    if (deliveredDeposit === undefined) {
      throw new Error("Expected deposit payment on delivered order");
    }

    const refundAllowed = await run(
      server.admin,
      `mutation($input: RefundOrderInput!) {
        refundOrder(input: $input) {
          __typename
          ... on Refund { id state }
          ... on ErrorResult { message }
        }
      }`,
      {
        input: {
          paymentId: deliveredDeposit.id,
          amount: deliveredDeposit.amount,
          reason: "Visszaküldés",
        },
      },
      z.object({
        refundOrder: z.object({ __typename: z.string(), id: z.string().optional() }),
      })
    );

    expect(refundAllowed.refundOrder.__typename).toBe("Refund");
  });
});

describe("refusing silent shipping method swaps on modification", () => {
  async function setCodOrderMinimum(orderMinimum: number): Promise<void> {
    const methods = await run(
      server.supersetAdmin,
      `query { shippingMethods { items { id code customFields { requiresAddress requiresPickupPoint deposit } } } }`,
      {},
      z.object({
        shippingMethods: z.object({
          items: z.array(
            z.object({
              id: z.string(),
              code: z.string(),
              customFields: z.object({
                requiresAddress: z.boolean().nullable(),
                requiresPickupPoint: z.boolean().nullable(),
                deposit: z.number().nullable(),
              }),
            })
          ),
        }),
      })
    );
    const cod = methods.shippingMethods.items.find((method) => method.code === "gls-utanvet");

    if (cod === undefined) {
      throw new Error("Expected gls-utanvet shipping method");
    }

    await run(
      server.supersetAdmin,
      `mutation($input: UpdateShippingMethodInput!) { updateShippingMethod(input: $input) { id } }`,
      {
        input: {
          id: cod.id,
          translations: [],
          customFields: cod.customFields,
          checker: {
            code: "default-shipping-eligibility-checker",
            arguments: [{ name: "orderMinimum", value: String(orderMinimum) }],
          },
        },
      },
      z.object({ updateShippingMethod: z.object({ id: z.string() }) })
    );
  }

  async function orderShippingCodes(orderId: string): Promise<string[]> {
    const data = await run(
      server.admin,
      `query($id: ID!) { order(id: $id) { shippingLines { shippingMethod { code } } } }`,
      { id: orderId },
      z.object({
        order: z.object({
          shippingLines: z.array(z.object({ shippingMethod: z.object({ code: z.string() }) })),
        }),
      })
    );

    return data.order.shippingLines.map((line) => line.shippingMethod.code);
  }

  it("refuses a modification that would silently swap an ineligible shipping method, unless the owner chooses or disables recalculation", async () => {
    await setCodOrderMinimum(6000);

    try {
      const order = await placeOrder(server, "gls-utanvet", [szalag(120, 2), szalag(150)]);

      expect(await recordDeposit(server, order)).toBe("DepositPaid");
      expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");

      // Removing the 150 cm ribbon drops subTotalWithTax from 7 800 Ft to 4 800 Ft
      // (< 6 000 Ft orderMinimum). Without our guard, Vendure would silently
      // swap gls-utanvet to szemelyes (0 Ft).
      const previewRefusal = await modify(
        order,
        [{ orderLineId: lineWith(order, 1), quantity: 0 }],
        true
      );
      const saveRefusal = await modify(
        order,
        [{ orderLineId: lineWith(order, 1), quantity: 0 }],
        false
      );

      expect(String(previewRefusal)).toMatch(/eredeti szállítási mód már nem választható/);
      expect(String(saveRefusal)).toMatch(/eredeti szállítási mód már nem választható/);

      expect(await orderShippingCodes(order.id)).toEqual(["gls-utanvet"]);

      // Turning off shipping recalculation keeps gls-utanvet and saves cleanly.
      const kept = await run(
        server.admin,
        MODIFY,
        {
          input: {
            orderId: order.id,
            dryRun: false,
            adjustOrderLines: [{ orderLineId: lineWith(order, 1), quantity: 0 }],
            options: { recalculateShipping: false },
          },
        },
        ModifyResult
      );

      expect(kept).toMatchObject({
        modifyOrder: { __typename: "Order", totalWithTax: 8300 },
      });
      expect(await orderShippingCodes(order.id)).toEqual(["gls-utanvet"]);

      // Explicitly selecting a new shipping method is allowed even with recalculation on.
      const methods = await run(
        server.supersetAdmin,
        `query { shippingMethods { items { id code } } }`,
        {},
        z.object({
          shippingMethods: z.object({
            items: z.array(z.object({ id: z.string(), code: z.string() })),
          }),
        })
      );
      const prepaid = methods.shippingMethods.items.find(
        (method) => method.code === "gls-elore-utalas"
      );

      if (prepaid === undefined) {
        throw new Error("Expected gls-elore-utalas shipping method");
      }

      const switched = await run(
        server.admin,
        MODIFY,
        {
          input: {
            orderId: order.id,
            dryRun: false,
            shippingMethodIds: [prepaid.id],
          },
        },
        ModifyResult
      );

      expect(switched).toMatchObject({
        modifyOrder: { __typename: "Order", totalWithTax: 7300 },
      });
      expect(await orderShippingCodes(order.id)).toEqual(["gls-elore-utalas"]);
    } finally {
      await setCodOrderMinimum(0);
    }
  });
});
