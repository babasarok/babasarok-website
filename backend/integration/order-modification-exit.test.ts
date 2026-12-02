/**
 * Seam: the lifecycle order process (backend/src/order-state-process.ts) vs.
 * Vendure's order modification. The default process lets `Modifying` exit
 * only into its own states, so an order entering it from our `DepositPaid`
 * had no way back. The way back is the state the order entered `Modifying`
 * from (its history) — never another custom state. A modification that
 * would raise the order's total is refused before anything is saved (the
 * owner cancels with a full refund and the buyer orders again instead).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";
import {
  placeOrder,
  recordBankTransfer,
  recordDeposit,
  transitionOrder,
  type Placed,
} from "./gls-flow";

let server: IntegrationServer;

async function orderTotal(order: Placed): Promise<number> {
  const data = await run(
    server.admin,
    `query($id: ID!) { order(id: $id) { totalWithTax } }`,
    { id: order.id },
    z.object({ order: z.object({ totalWithTax: z.number() }) })
  );

  return data.order.totalWithTax;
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

async function modify(order: Placed, quantity: number, dryRun: boolean): Promise<unknown> {
  const line = order.lines[0];

  if (line === undefined) {
    throw new Error("the order has no line");
  }

  return run(
    server.admin,
    MODIFY,
    {
      input: { orderId: order.id, dryRun, adjustOrderLines: [{ orderLineId: line.id, quantity }] },
    },
    ModifyResult
  ).catch((e: unknown) => e);
}

describe("an order modification that raises the total", () => {
  it("is refused at the preview and at the save, and the order stays as it was", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120, 2)]);

    await recordBankTransfer(server, order);
    await transitionOrder(server, order, "Modifying");

    for (const dryRun of [true, false]) {
      const refused = await modify(order, 3, dryRun);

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

    expect(await modify(order, 1, true)).toMatchObject({
      modifyOrder: { __typename: "Order" },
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
