/**
 * Seam: Vendure assigns everything created in a storefront channel to the
 * default channel too, resolves tokenless shop requests to it, and its stock
 * assign mutations copy amounts across channels unchanged. With HU on its own
 * channel (ADR 0025) the storefronts stay apart, and the admin and shop API
 * interceptors keep the default channel — the admin superset — out of selling
 * and authoring.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { STOREFRONTS } from "../src/shared/storefront";
import { seedEurReadyMade } from "./eur-storefront";
import { run, startServer, type IntegrationServer } from "./harness";

const IdsSchema = z.object({ items: z.array(z.object({ id: z.string() })) });

const SUPERSET_SKU = "superset-kesz";

const UPDATE_VARIANT = `mutation($input: UpdateProductVariantInput!) {
  updateProductVariant(input: $input) { id }
}`;

const UPDATE_CHANNEL = `mutation($input: UpdateChannelInput!) {
  updateChannel(input: $input) { ... on Channel { id } }
}`;

const SupersetVariantSchema = z.object({
  productVariants: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        price: z.number(),
        prices: z.array(z.object({ currencyCode: z.string(), price: z.number() })),
      })
    ),
  }),
});

let server: IntegrationServer;
let huChannelToken: string;
let eurChannelId: string;

beforeAll(async () => {
  server = await startServer();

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

  huChannelToken = activeChannel.token;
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
    server.admin.setChannelToken(huChannelToken);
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

describe("the default channel, the admin superset", () => {
  it("refuses shop requests without a storefront channel token", async () => {
    const tokenless = server.newShopSession();

    tokenless.setChannelToken("");

    await expect(
      run(tokenless, `query { activeChannel { code } }`, {}, z.unknown())
    ).rejects.toThrow("This request names no storefront channel");
  });

  it("refuses creating a promotion there", async () => {
    await expect(
      run(
        server.supersetAdmin,
        `mutation($input: CreatePromotionInput!) {
          createPromotion(input: $input) { ... on Promotion { id } }
        }`,
        {
          input: {
            enabled: false,
            conditions: [],
            actions: [{ code: "free_shipping", arguments: [] }],
            translations: [{ languageCode: "hu", name: "Superset", description: "" }],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("Az alapértelmezett csatorna az áruházak közös nézete");
  });

  it("saves a variant's other fields there and refuses a changed price", async () => {
    await seedEurReadyMade(server, {
      name: "Szuperhalmaz késztermék",
      slug: "szuperhalmaz-kesztermek",
      sku: SUPERSET_SKU,
      hufPrice: 15_000,
      eurPrice: 1999,
    });

    const variant = await supersetVariant();

    await run(
      server.supersetAdmin,
      UPDATE_VARIANT,
      {
        input: {
          id: variant.id,
          price: variant.price,
          prices: variant.prices,
          translations: [{ languageCode: "hu", name: "Átnevezett szuperhalmaz" }],
        },
      },
      z.unknown()
    );

    expect((await supersetVariant()).name).toBe("Átnevezett szuperhalmaz");

    await expect(
      run(
        server.supersetAdmin,
        UPDATE_VARIANT,
        { input: { id: variant.id, price: 16_000 } },
        z.unknown()
      )
    ).rejects.toThrow("az itt megadott ár egyik áruházban sem jelenik meg");
    expect((await supersetVariant()).price).toBe(15_000);
  });

  it("saves the default channel's unchanged settings and refuses a storefront setting", async () => {
    const { activeChannel } = await run(
      server.supersetAdmin,
      `query { activeChannel { id pricesIncludeTax customFields { vatMode } } }`,
      {},
      z.object({
        activeChannel: z.object({
          id: z.string(),
          pricesIncludeTax: z.boolean(),
          customFields: z.object({ vatMode: z.string().nullable() }),
        }),
      })
    );

    const otherVatMode = activeChannel.customFields.vatMode === "aam" ? "standard" : "aam";

    await run(
      server.supersetAdmin,
      UPDATE_CHANNEL,
      {
        input: {
          id: activeChannel.id,
          pricesIncludeTax: activeChannel.pricesIncludeTax,
          customFields: { vatMode: activeChannel.customFields.vatMode },
        },
      },
      z.unknown()
    );

    await expect(
      run(
        server.supersetAdmin,
        UPDATE_CHANNEL,
        { input: { id: activeChannel.id, customFields: { vatMode: otherVatMode } } },
        z.unknown()
      )
    ).rejects.toThrow("egyik áruházra sem hat");
    await expect(
      run(
        server.admin,
        UPDATE_CHANNEL,
        { input: { id: activeChannel.id, pricesIncludeTax: !activeChannel.pricesIncludeTax } },
        z.unknown()
      )
    ).rejects.toThrow("egyik áruházra sem hat");
  });
});

async function supersetVariant(): Promise<
  z.output<typeof SupersetVariantSchema>["productVariants"]["items"][number]
> {
  const { productVariants } = await run(
    server.supersetAdmin,
    `query($sku: String!) {
      productVariants(options: { filter: { sku: { eq: $sku } } }) {
        items { id name price prices { currencyCode price } }
      }
    }`,
    { sku: SUPERSET_SKU },
    SupersetVariantSchema
  );
  const variant = productVariants.items.at(0);

  if (variant === undefined) {
    throw new Error(`No variant ${SUPERSET_SKU} in the default channel.`);
  }

  return variant;
}

describe("objects created in a storefront channel", () => {
  it("keeps a promotion created in the EUR channel out of the HU channel", async () => {
    const { createPromotion } = await inChannel(STOREFRONTS.eur.channel.token, () =>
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

    expect(await promotionIds(STOREFRONTS.eur.channel.token)).toContain(createPromotion.id);
    expect(await promotionIds(huChannelToken)).not.toContain(createPromotion.id);
  });

  it("keeps a shipping method created in the EUR channel out of the HU channel", async () => {
    const { createShippingMethod } = await inChannel(STOREFRONTS.eur.channel.token, () =>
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

    expect(await shippingMethodIds(STOREFRONTS.eur.channel.token)).toContain(
      createShippingMethod.id
    );
    expect(await shippingMethodIds(huChannelToken)).not.toContain(createShippingMethod.id);
  });

  it("keeps a payment method created in the EUR channel out of the HU channel", async () => {
    const { createPaymentMethod } = await inChannel(STOREFRONTS.eur.channel.token, () =>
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

    expect(await paymentMethodIds(STOREFRONTS.eur.channel.token)).toContain(createPaymentMethod.id);
    expect(await paymentMethodIds(huChannelToken)).not.toContain(createPaymentMethod.id);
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

    expect(await promotionIds(huChannelToken)).toContain(createPromotion.id);
    expect(await promotionIds(STOREFRONTS.eur.channel.token)).not.toContain(createPromotion.id);
  });
});

describe("assigning to a channel of another currency", () => {
  it("refuses a HU promotion into the EUR channel", async () => {
    const [promotionId] = await promotionIds(huChannelToken);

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
    const [shippingMethodId] = await shippingMethodIds(huChannelToken);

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
    expect(await paymentMethodIds(STOREFRONTS.eur.channel.token)).not.toContain(bankTransfer?.id);

    await run(
      server.admin,
      `mutation($input: AssignPaymentMethodsToChannelInput!) {
        assignPaymentMethodsToChannel(input: $input) { id }
      }`,
      { input: { paymentMethodIds: [bankTransfer?.id], channelId: eurChannelId } },
      z.unknown()
    );

    expect(await paymentMethodIds(STOREFRONTS.eur.channel.token)).toContain(bankTransfer?.id);
  });
});
