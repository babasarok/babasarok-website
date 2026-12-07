/**
 * Seam: Vendure's services assign every new promotion, shipping method and
 * payment method to the default channel too, and its stock assign mutations
 * copy amounts across channels unchanged — our blocking event handler and the
 * admin API interceptor must keep each one in its own storefront channel.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { STOREFRONTS } from "../src/shared/storefront";
import { run, startServer, type IntegrationServer } from "./harness";

const EUR_CHANNEL_TOKEN = "storefront-scope-eur-token";

const IdsSchema = z.object({ items: z.array(z.object({ id: z.string() })) });

let server: IntegrationServer;
let defaultChannelToken: string;
let eurChannelId: string;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });

  const { activeChannel, channels } = await run(
    server.admin,
    `query { activeChannel { token } channels { items { id code } } }`,
    {},
    z.object({
      activeChannel: z.object({ token: z.string() }),
      channels: z.object({ items: z.array(z.object({ id: z.string(), code: z.string() })) }),
    })
  );

  const eurChannel = channels.items.find(
    (channel) => channel.code === STOREFRONTS.eur.channel.code
  );

  if (eurChannel === undefined) {
    throw new Error("The EUR channel was not provisioned.");
  }

  defaultChannelToken = activeChannel.token;
  eurChannelId = eurChannel.id;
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

async function promotionIds(token: string): Promise<string[]> {
  const { promotions } = await inChannel(token, () =>
    run(
      server.admin,
      `query { promotions { items { id } } }`,
      {},
      z.object({ promotions: IdsSchema })
    )
  );

  return promotions.items.map((item) => item.id);
}

async function shippingMethodIds(token: string): Promise<string[]> {
  const { shippingMethods } = await inChannel(token, () =>
    run(
      server.admin,
      `query { shippingMethods { items { id } } }`,
      {},
      z.object({ shippingMethods: IdsSchema })
    )
  );

  return shippingMethods.items.map((item) => item.id);
}

async function paymentMethodIds(token: string): Promise<string[]> {
  const { paymentMethods } = await inChannel(token, () =>
    run(
      server.admin,
      `query { paymentMethods { items { id } } }`,
      {},
      z.object({ paymentMethods: IdsSchema })
    )
  );

  return paymentMethods.items.map((item) => item.id);
}

describe("objects created in a storefront channel", () => {
  it("keeps a promotion created in the EUR channel out of the HU channel", async () => {
    const { createPromotion } = await inChannel(EUR_CHANNEL_TOKEN, () =>
      run(
        server.admin,
        `mutation($input: CreatePromotionInput!) {
          createPromotion(input: $input) { ... on Promotion { id } }
        }`,
        {
          input: {
            enabled: true,
            conditions: [
              {
                code: "minimum_order_amount",
                arguments: [
                  { name: "amount", value: "5000" },
                  { name: "taxInclusive", value: "true" },
                ],
              },
            ],
            actions: [{ code: "free_shipping", arguments: [] }],
            translations: [{ languageCode: "hu", name: "EUR free shipping", description: "" }],
          },
        },
        z.object({ createPromotion: z.object({ id: z.string() }) })
      )
    );

    expect(await promotionIds(EUR_CHANNEL_TOKEN)).toContain(createPromotion.id);
    expect(await promotionIds(defaultChannelToken)).not.toContain(createPromotion.id);
  });

  it("keeps a shipping method created in the EUR channel out of the HU channel", async () => {
    const { createShippingMethod } = await inChannel(EUR_CHANNEL_TOKEN, () =>
      run(
        server.admin,
        `mutation($input: CreateShippingMethodInput!) {
          createShippingMethod(input: $input) { id }
        }`,
        {
          input: {
            code: "storefront-scope-eur-method",
            fulfillmentHandler: "manual-fulfillment",
            checker: {
              code: "default-shipping-eligibility-checker",
              arguments: [{ name: "orderMinimum", value: "0" }],
            },
            calculator: {
              code: "vat-mode-shipping-calculator",
              arguments: [{ name: "rate", value: "990" }],
            },
            translations: [{ languageCode: "hu", name: "EUR method", description: "" }],
            customFields: { requiresAddress: true, deposit: 0 },
          },
        },
        z.object({ createShippingMethod: z.object({ id: z.string() }) })
      )
    );

    expect(await shippingMethodIds(EUR_CHANNEL_TOKEN)).toContain(createShippingMethod.id);
    expect(await shippingMethodIds(defaultChannelToken)).not.toContain(createShippingMethod.id);
  });

  it("keeps a payment method created in the EUR channel out of the HU channel", async () => {
    const { createPaymentMethod } = await inChannel(EUR_CHANNEL_TOKEN, () =>
      run(
        server.admin,
        `mutation($input: CreatePaymentMethodInput!) {
          createPaymentMethod(input: $input) { id }
        }`,
        {
          input: {
            code: "storefront-scope-eur-payment",
            enabled: true,
            handler: { code: "bank-transfer", arguments: [] },
            translations: [{ languageCode: "hu", name: "EUR payment", description: "" }],
          },
        },
        z.object({ createPaymentMethod: z.object({ id: z.string() }) })
      )
    );

    expect(await paymentMethodIds(EUR_CHANNEL_TOKEN)).toContain(createPaymentMethod.id);
    expect(await paymentMethodIds(defaultChannelToken)).not.toContain(createPaymentMethod.id);
  });

  it("leaves a promotion created in the HU channel in the HU channel", async () => {
    const { createPromotion } = await run(
      server.admin,
      `mutation($input: CreatePromotionInput!) {
        createPromotion(input: $input) { ... on Promotion { id } }
      }`,
      {
        input: {
          enabled: false,
          conditions: [
            {
              code: "minimum_order_amount",
              arguments: [
                { name: "amount", value: "60000" },
                { name: "taxInclusive", value: "true" },
              ],
            },
          ],
          actions: [{ code: "free_shipping", arguments: [] }],
          translations: [{ languageCode: "hu", name: "HU promotion", description: "" }],
        },
      },
      z.object({ createPromotion: z.object({ id: z.string() }) })
    );

    expect(await promotionIds(defaultChannelToken)).toContain(createPromotion.id);
    expect(await promotionIds(EUR_CHANNEL_TOKEN)).not.toContain(createPromotion.id);
  });
});

describe("assigning to a channel of another currency", () => {
  it("refuses a HU promotion into the EUR channel", async () => {
    const [promotionId] = await promotionIds(defaultChannelToken);

    expect(promotionId).toBeDefined();

    await expect(
      run(
        server.admin,
        `mutation($input: AssignPromotionsToChannelInput!) {
          assignPromotionsToChannel(input: $input) { id }
        }`,
        { input: { promotionIds: [promotionId], channelId: eurChannelId } },
        z.unknown()
      )
    ).rejects.toThrow("A promóció összegei HUF pénznemben vannak megadva");
  });

  it("refuses a HU shipping method into the EUR channel", async () => {
    const [shippingMethodId] = await shippingMethodIds(defaultChannelToken);

    expect(shippingMethodId).toBeDefined();

    await expect(
      run(
        server.admin,
        `mutation($input: AssignShippingMethodsToChannelInput!) {
          assignShippingMethodsToChannel(input: $input) { id }
        }`,
        { input: { shippingMethodIds: [shippingMethodId], channelId: eurChannelId } },
        z.unknown()
      )
    ).rejects.toThrow("A szállítási mód összegei HUF pénznemben vannak megadva");
  });

  it("still lets a payment method be assigned to the EUR channel", async () => {
    const { paymentMethods } = await run(
      server.admin,
      `query { paymentMethods(options: { filter: { code: { eq: "bank-transfer" } } }) { items { id } } }`,
      {},
      z.object({ paymentMethods: IdsSchema })
    );

    const [bankTransfer] = paymentMethods.items;

    expect(bankTransfer).toBeDefined();
    expect(await paymentMethodIds(EUR_CHANNEL_TOKEN)).not.toContain(bankTransfer?.id);

    await run(
      server.admin,
      `mutation($input: AssignPaymentMethodsToChannelInput!) {
        assignPaymentMethodsToChannel(input: $input) { id }
      }`,
      { input: { paymentMethodIds: [bankTransfer?.id], channelId: eurChannelId } },
      z.unknown()
    );

    expect(await paymentMethodIds(EUR_CHANNEL_TOKEN)).toContain(bankTransfer?.id);
  });
});
