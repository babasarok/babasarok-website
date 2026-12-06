/**
 * Seam: the stored definition's per-storefront projection at its two shop-API
 * read points (ADR 0023 S2.5, the two-read-point projection): the shop
 * `productDefinition` field and the order line valuation. The same
 * configuration must sell in the HU and EUR channels at each channel's
 * authored price — HU whole forints, EUR cents — and a partly priced
 * definition must not sell in the EUR storefront while HU is unaffected.
 * Membership is the owner's act (ADR 0022 decision 9, revised): the fully
 * priced product enters the EUR storefront through the assign mutation in the
 * setup, the partly priced one stays out.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { run, startServer, type IntegrationServer } from "./harness";
import { addLine, newShopper, type Shopper } from "./shop";

const EUR_CHANNEL_TOKEN = "m14-projection-int-token";

const DefinitionSchema = z.object({
  basePrice: z.number(),
  fields: z.array(
    z.object({ id: z.string(), options: z.array(z.object({ id: z.string(), price: z.number() })) })
  ),
});

const ShopProductSchema = z.object({
  product: z
    .object({
      productDefinition: DefinitionSchema.nullable(),
      variants: z.array(z.object({ sku: z.string(), priceWithTax: z.number(), price: z.number() })),
    })
    .nullable(),
});
const OrderLineSchema = z.object({
  activeOrder: z
    .object({ lines: z.array(z.object({ unitPriceWithTax: z.number() })).min(1) })
    .nullable(),
});

const FULLY_PRICED_ID = "m14-full";
const PARTLY_PRICED_ID = "m14-partly";

let server: IntegrationServer;
let fullProductId: string;
let partlyProductId: string;

const ASSIGN_MUTATION = `mutation($input: ConfiguratorStorefrontInput!) {
  assignConfiguratorToStorefront(input: $input) { productAssigned }
}`;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });

  fullProductId = await seedDefinition(FULLY_PRICED_ID, {
    id: FULLY_PRICED_ID,
    basePrice: { hu: 9000, eur: 2000 },
    pricing: { kind: "unit" },
    forbiddenMaterialCombinations: [],
    fields: [
      {
        kind: "choice",
        id: "meret",
        label: { hu: "Méret" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kicsi", label: { hu: "Kicsi" }, price: { hu: 0, eur: 0 } },
          { id: "nagy", label: { hu: "Nagy" }, price: { hu: 1000, eur: 300 } },
        ],
      },
    ],
  });

  await run(
    server.admin,
    ASSIGN_MUTATION,
    { input: { productId: fullProductId, storefrontCode: "eur" } },
    z.unknown()
  );

  partlyProductId = await seedDefinition(PARTLY_PRICED_ID, {
    id: PARTLY_PRICED_ID,
    basePrice: { hu: 8000, eur: 1500 },
    pricing: { kind: "unit" },
    forbiddenMaterialCombinations: [],
    fields: [
      {
        kind: "choice",
        id: "meret",
        label: { hu: "Méret" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kicsi", label: { hu: "Kicsi" }, price: { hu: 0 } },
          { id: "nagy", label: { hu: "Nagy" }, price: { hu: 500, eur: 200 } },
        ],
      },
    ],
  });
});

afterAll(async () => {
  await server.stop();
});

describe("The fully priced configuration in both storefronts", () => {
  it("projects HU whole forints at the shop field and the line valuation", async () => {
    const hu = server.newShopSession();
    const { product } = await run(
      hu,
      `query($id: ID!) {
        product(id: $id) {
          productDefinition
          variants { sku price priceWithTax }
        }
      }`,
      { id: fullProductId },
      ShopProductSchema
    );

    if (product === null) {
      throw new Error("The fully priced product must sell in the HU storefront");
    }

    expect(product.productDefinition).toEqual({
      basePrice: 9000,
      fields: [
        {
          id: "meret",
          options: [
            { id: "kicsi", price: 0 },
            { id: "nagy", price: 1000 },
          ],
        },
      ],
    });
    expect(product.variants[0]?.priceWithTax).toBe(9000);

    const shopper: Shopper = { client: hu, server };
    await addLine(shopper, {
      sku: "m14-full",
      selections: { meret: { kind: "option", value: "nagy" } },
    });

    const order = await run(
      hu,
      `query { activeOrder { lines { unitPriceWithTax } } }`,
      {},
      OrderLineSchema
    );

    expect(order.activeOrder?.lines[0]?.unitPriceWithTax).toBe(10_000);
  });

  it("projects EUR cents at the shop field and the line valuation", async () => {
    const shopper = newShopper(server);

    shopper.client.setChannelToken(EUR_CHANNEL_TOKEN);

    const { product } = await run(
      shopper.client,
      `query($id: ID!) {
        product(id: $id) {
          productDefinition
          variants { sku price priceWithTax }
        }
      }`,
      { id: fullProductId },
      ShopProductSchema
    );

    if (product === null) {
      throw new Error("The fully priced product must sell in the EUR storefront");
    }

    expect(product.productDefinition).toEqual({
      basePrice: 2000,
      fields: [
        {
          id: "meret",
          options: [
            { id: "kicsi", price: 0 },
            { id: "nagy", price: 300 },
          ],
        },
      ],
    });
    // The variant's row is display data (the sync writes the authored base
    // price there); the authored amounts the buyer pays come from the
    // definition, valued below.
    expect(product.variants[0]?.price).toBe(2000);

    await addLine(shopper, {
      sku: "m14-full",
      selections: { meret: { kind: "option", value: "nagy" } },
    });

    const order = await run(
      shopper.client,
      `query { activeOrder { lines { unitPriceWithTax } } }`,
      {},
      OrderLineSchema
    );

    expect(order.activeOrder?.lines[0]?.unitPriceWithTax).toBe(2300);
  });
});

describe("The partly priced product", () => {
  it("is not sold in the EUR storefront", async () => {
    const shopper = newShopper(server);

    shopper.client.setChannelToken(EUR_CHANNEL_TOKEN);

    const { product } = await run(
      shopper.client,
      `query($id: ID!) { product(id: $id) { productDefinition variants { sku } } }`,
      { id: partlyProductId },
      ShopProductSchema
    );

    expect(product).toBeNull();

    const refused = await addPartlyLine(shopper).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);
  });

  it("is unaffected in the HU storefront", async () => {
    const hu = server.newShopSession();
    const { product } = await run(
      hu,
      `query($id: ID!) {
        product(id: $id) {
          productDefinition
          variants { sku price priceWithTax }
        }
      }`,
      { id: partlyProductId },
      ShopProductSchema
    );

    if (product === null) {
      throw new Error("The partly priced product must still sell in the HU storefront");
    }

    expect(product.productDefinition).toEqual({
      basePrice: 8000,
      fields: [
        {
          id: "meret",
          options: [
            { id: "kicsi", price: 0 },
            { id: "nagy", price: 500 },
          ],
        },
      ],
    });
    expect(product.variants[0]?.priceWithTax).toBe(8000);

    const shopper: Shopper = { client: hu, server };
    await addLine(shopper, {
      sku: "m14-partly",
      selections: { meret: { kind: "option", value: "nagy" } },
    });

    const order = await run(
      hu,
      `query { activeOrder { lines { unitPriceWithTax } } }`,
      {},
      OrderLineSchema
    );

    expect(order.activeOrder?.lines[0]?.unitPriceWithTax).toBe(8500);
  });
});

async function addPartlyLine(shopper: Shopper): Promise<unknown> {
  await addLine(shopper, {
    sku: "m14-partly",
    selections: { meret: { kind: "option", value: "nagy" } },
  });

  return null;
}

async function seedDefinition(
  productId: string,
  definition: Record<string, unknown>
): Promise<string> {
  try {
    await run(
      server.admin,
      `mutation($definition: JSON!, $name: String!) {
        createProductDefinition(definition: $definition, name: $name) { productId }
      }`,
      { definition, name: productId },
      z.unknown()
    );
  } catch (error) {
    console.log("create failed", JSON.stringify(error));
    throw error;
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { productDefinition } = await run(
      server.admin,
      `query($productId: String!) {
        productDefinition(productId: $productId) { nativeProductId syncState syncError }
      }`,
      { productId },
      z.object({
        productDefinition: z.object({
          nativeProductId: z.number().nullable(),
          syncState: z.string(),
          syncError: z.string().nullable(),
        }),
      })
    );

    if (productDefinition.syncState === "failed") {
      throw new Error(productDefinition.syncError ?? `Sync failed: ${productId}`);
    }

    if (productDefinition.syncState === "synced" && productDefinition.nativeProductId !== null) {
      return String(productDefinition.nativeProductId);
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`The definition sync did not finish in time: ${productId}`);
}
