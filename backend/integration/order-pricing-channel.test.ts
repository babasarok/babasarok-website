/**
 * Seam: Vendure prices draft-order mutations and order modifications with the
 * admin request's active channel; the admin API interceptor must refuse them
 * outside the order's own storefront channel before Vendure reprices.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { run, startServer, type IntegrationServer } from "./harness";

const EUR_CHANNEL_TOKEN = "order-pricing-channel-eur-token";

let server: IntegrationServer;
let defaultChannelToken: string;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });

  const { activeChannel } = await run(
    server.admin,
    `query { activeChannel { token } }`,
    {},
    z.object({ activeChannel: z.object({ token: z.string() }) })
  );

  defaultChannelToken = activeChannel.token;
});

afterAll(async () => {
  await server.stop();
});

async function inChannel<T>(token: string, action: () => Promise<T>): Promise<T> {
  server.admin.setChannelToken(token);

  try {
    return await action();
  } finally {
    server.admin.setChannelToken(defaultChannelToken);
  }
}

async function draftOrderIn(token: string): Promise<string> {
  const { createDraftOrder } = await inChannel(token, () =>
    run(
      server.admin,
      `mutation { createDraftOrder { id } }`,
      {},
      z.object({ createDraftOrder: z.object({ id: z.string() }) })
    )
  );

  return createDraftOrder.id;
}

function unsetShippingAddress(orderId: string): Promise<unknown> {
  return run(
    server.admin,
    `mutation($orderId: ID!) { unsetDraftOrderShippingAddress(orderId: $orderId) { id } }`,
    { orderId },
    z.unknown()
  );
}

describe("pricing an order outside its storefront channel", () => {
  it("refuses an EUR draft order's mutations from the HU channel", async () => {
    const orderId = await draftOrderIn(EUR_CHANNEL_TOKEN);

    await expect(
      run(
        server.admin,
        `mutation($orderId: ID!, $input: AddItemToDraftOrderInput!) {
          addItemToDraftOrder(orderId: $orderId, input: $input) { __typename }
        }`,
        { orderId, input: { productVariantId: "1", quantity: 1 } },
        z.unknown()
      )
    ).rejects.toThrow("Válts a dashboardban a(z) „eur” csatornára");

    await expect(unsetShippingAddress(orderId)).rejects.toThrow("„eur” csatornára");
  });

  it("refuses modifying an EUR order from the HU channel", async () => {
    const orderId = await draftOrderIn(EUR_CHANNEL_TOKEN);

    await expect(
      run(
        server.admin,
        `mutation($input: ModifyOrderInput!) { modifyOrder(input: $input) { __typename } }`,
        { input: { orderId, dryRun: true } },
        z.unknown()
      )
    ).rejects.toThrow("Válts a dashboardban a(z) „eur” csatornára");
  });

  it("refuses a HU draft order's mutations from the EUR channel", async () => {
    const orderId = await draftOrderIn(defaultChannelToken);

    await expect(inChannel(EUR_CHANNEL_TOKEN, () => unsetShippingAddress(orderId))).rejects.toThrow(
      "Válts a dashboardban az alapértelmezett csatornára"
    );
  });

  it("allows each draft order's mutations in its own channel", async () => {
    const eurOrderId = await draftOrderIn(EUR_CHANNEL_TOKEN);
    const huOrderId = await draftOrderIn(defaultChannelToken);

    await expect(
      inChannel(EUR_CHANNEL_TOKEN, () => unsetShippingAddress(eurOrderId))
    ).resolves.toBeDefined();
    await expect(unsetShippingAddress(huOrderId)).resolves.toBeDefined();
  });
});
