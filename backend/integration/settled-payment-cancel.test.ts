/**
 * Seam: our payment process (backend/src/payment-state-process.ts) vs.
 * Vendure's payment state machine and the dashboard's payment actions (read
 * from the payment's `nextStates`). Cancelling a settled payment moved no
 * money yet left the order unpaid and its money unrefundable — order 25 was
 * stranded in `Modifying` that way. Settled money goes back only through a
 * refund.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { placeOrder, recordBankTransfer } from "./gls-flow";
import { run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
});

afterAll(async () => {
  await server.stop();
});

const PaymentsSchema = z.object({
  order: z.object({
    state: z.string(),
    payments: z.array(
      z.object({ id: z.string(), state: z.string(), nextStates: z.array(z.string()) })
    ),
  }),
});

async function orderPayments(orderId: string): Promise<z.output<typeof PaymentsSchema>["order"]> {
  const data = await run(
    server.admin,
    `query($id: ID!) { order(id: $id) { state payments { id state nextStates } } }`,
    { id: orderId },
    PaymentsSchema
  );

  return data.order;
}

describe("a settled payment", () => {
  it("offers no cancellation, refuses one, and the order stays paid", async () => {
    const order = await placeOrder(server, "gls-elore-utalas", [szalag(120)]);

    expect(await recordBankTransfer(server, order)).toBe("PaymentSettled");

    const [payment] = (await orderPayments(order.id)).payments;

    expect(payment).toMatchObject({ state: "Settled", nextStates: [] });

    const CancelResultSchema = z.object({
      cancelPayment: z.object({ __typename: z.string() }),
    });
    const refused = await run(
      server.admin,
      `mutation($id: ID!) { cancelPayment(id: $id) { __typename } }`,
      { id: payment?.id },
      CancelResultSchema
    );

    expect(refused.cancelPayment.__typename).toBe("PaymentStateTransitionError");
    expect(await orderPayments(order.id)).toMatchObject({
      state: "PaymentSettled",
      payments: [{ state: "Settled" }],
    });
  });
});
