/**
 * Seam: the Magyar Posta dummy (docs/specs/magyar-posta.md) vs. the order
 * flow — the legally required checkout option with no fulfillment of its
 * own. The seed's method vs. the shop API; the placement relay's owner
 * email; the `posta` handler's refusal; and the switch through Vendure's
 * order modification — the lifecycle process's `ArrangingPayment →
 * Modifying` (guarded way back), which the owner walks while the order is
 * still unpaid so the buyer pays the corrected total.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import {
  emailText,
  emailsFor,
  forintText,
  run,
  startServer,
  type IntegrationServer,
} from "./harness";
import {
  fulfill,
  FulfillResultSchema,
  GLS_SENDER,
  handlerError,
  placeOrder,
  recordBankTransfer,
  setSender,
  transitionOrder,
  type FulfillResult,
  type Placed,
} from "./gls-flow";
import { szalag } from "./lines";

const OWNER_EMAIL = "rendeles@babasarok.test";

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await setSender(server, GLS_SENDER);
});

afterAll(async () => {
  await server.stop();
});

async function glsPrepaidMethodId(): Promise<string> {
  const data = await run(
    server.admin,
    `query {
      shippingMethods(options: { filter: { code: { eq: "gls-elore-utalas" } } }) {
        items { id }
      }
    }`,
    {},
    z.object({
      shippingMethods: z.object({ items: z.tuple([z.object({ id: z.string() })]) }),
    })
  );

  return data.shippingMethods.items[0].id;
}

/** A `posta`-handler fulfillment attempt, the way the dashboard would send it. */
async function fulfillWithPostaHandler(order: Placed): Promise<FulfillResult> {
  const result = await run(
    server.admin,
    `mutation($input: FulfillOrderInput!) {
      addFulfillmentToOrder(input: $input) {
        __typename
        ... on Fulfillment { id method trackingCode state }
        ... on CreateFulfillmentError { errorCode message fulfillmentHandlerError }
        ... on ErrorResult { errorCode message }
      }
    }`,
    {
      input: {
        lines: order.lines.map((l) => ({ orderLineId: l.id, quantity: l.quantity })),
        handler: { code: "posta", arguments: [] },
      },
    },
    FulfillResultSchema
  );

  return result.addFulfillmentToOrder;
}

describe("a Magyar Posta order", () => {
  it("is placed at 10 000 Ft shipping and emails the owner the two exits", async () => {
    const order = await placeOrder(server, "posta", [szalag(120)]);

    expect(order.totalWithTax).toBe(2400 + 10_000);

    const emails = await emailsFor(order.code, 3);
    const posta = emails.find((email) => email.subject.startsWith("Magyar Postás rendelés"));

    expect(posta?.recipient).toBe(OWNER_EMAIL);
    expect(posta?.subject).toBe(`Magyar Postás rendelés: ${order.code}`);

    const body = emailText(posta?.body ?? "");

    expect(body).toContain("Magyar Posta házhozszállítás");
    expect(body).toContain(forintText(10_000));
    expect(body).toContain(forintText(order.totalWithTax));
    expect(body).toContain("Kovács Béla");
    expect(body).toContain("GLS");
    expect(body).toContain("érvénytelenít");
    expect(body).toContain(order.code);
  });

  it("refuses the posta handler's fulfillment attempt", async () => {
    const order = await placeOrder(server, "posta", [szalag(120)]);
    await recordBankTransfer(server, order);

    const result = await fulfillWithPostaHandler(order);

    expect(result.__typename).toBe("CreateFulfillmentError");
    expect(handlerError(result)).toContain("Magyar Posta");
  });

  it("refuses the GLS handler too, until the shipping method is switched", async () => {
    const order = await placeOrder(server, "posta", [szalag(120)]);
    await recordBankTransfer(server, order);

    const result = await fulfill(server, order);

    expect(result.__typename).toBe("CreateFulfillmentError");
    expect(handlerError(result)).toContain("nem GLS");
  });

  it("switches to GLS through a modification on the unpaid order, then ships as a GLS order", async () => {
    const order = await placeOrder(server, "posta", [szalag(120)]);

    expect(await transitionOrder(server, order, "Modifying")).toBe("Modifying");

    const switched = await run(
      server.admin,
      `mutation($orderId: ID!, $shippingMethodId: ID!) {
        modifyOrder(input: { orderId: $orderId, dryRun: false, shippingMethodIds: [$shippingMethodId] }) {
          __typename
          ... on Order { state totalWithTax shippingWithTax }
          ... on ErrorResult { errorCode message }
        }
      }`,
      { orderId: order.id, shippingMethodId: await glsPrepaidMethodId() },
      z.object({
        modifyOrder: z.object({
          __typename: z.string(),
          state: z.string().optional(),
          totalWithTax: z.number().optional(),
          shippingWithTax: z.number().optional(),
        }),
      })
    );

    expect(switched.modifyOrder).toMatchObject({
      __typename: "Order",
      state: "Modifying",
      totalWithTax: 2400 + 2500,
      shippingWithTax: 2500,
    });

    // Inside the modification, the only way back is the state it was
    // entered from — never the deposit branch.
    const refused = await run(
      server.admin,
      `mutation($orderId: ID!, $state: String!) {
        transitionOrderToState(id: $orderId, state: $state) {
          ... on OrderStateTransitionError { transitionError }
        }
      }`,
      { orderId: order.id, state: "DepositPaid" },
      z.object({ transitionOrderToState: z.object({ transitionError: z.string().optional() }) })
    );

    expect(refused.transitionOrderToState.transitionError).toContain("amelyből indult");

    // The way back is the state the modification was entered from.
    expect(await transitionOrder(server, order, "ArrangingPayment")).toBe("ArrangingPayment");

    // The switched order is an ordinary prepaid GLS order.
    expect(await recordBankTransfer(server, order)).toBe("PaymentSettled");

    const fulfillment = await fulfill(server, order);

    expect(fulfillment.__typename).toBe("Fulfillment");
  });
});
