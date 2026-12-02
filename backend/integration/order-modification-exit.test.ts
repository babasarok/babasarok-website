/**
 * Seam: the lifecycle order process (backend/src/order-state-process.ts) vs.
 * Vendure's order modification. The default process lets `Modifying` exit
 * only into its own states, so an order entering it from our `DepositPaid`
 * had no way back. The way back is the state the order entered `Modifying`
 * from (its history) — never another custom state.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";
import { placeOrder, recordBankTransfer, recordDeposit, transitionOrder } from "./gls-flow";

let server: IntegrationServer;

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
