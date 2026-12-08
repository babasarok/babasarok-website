/**
 * Seam: the storefront card's server calls (`addProductToStorefront`,
 * `setStorefrontPrices`, `removeProductFromStorefront`) versus Vendure's
 * per-channel product membership and `ProductVariantPrice` rows — a new
 * product is in no storefront, the typed prices must be the prices the shop
 * APIs sell at in each storefront's currency, HU and EUR alike, from any
 * dashboard channel the mutation runs in, the guarded stock assignment paths
 * must stay out of it, and a variant created later must be out of every
 * storefront by the time its creation returns — or the creation fails —
 * until the dialog adds it (ADR 0023 decision 5, ADR 0025).
 */
import path from "node:path";
import gql from "graphql-tag";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  Channel,
  ProductOptionGroup,
  ProductVariant,
  ProductVariantService,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import type { StoredProductDefinitionInput } from "../src/shared/product-definition/stored";
import { STOREFRONTS } from "../src/shared/storefront";
import { run, startServer, type IntegrationServer } from "./harness";

const EUR_CHANNEL_TOKEN = "m11-ready-made-int-token";

const MembershipSchema = z.object({
  addProductToStorefront: z.object({
    storefrontCode: z.string(),
    productAssigned: z.boolean(),
    variants: z.array(
      z.object({
        variantId: z.string(),
        name: z.string(),
        sku: z.string(),
        assigned: z.boolean(),
        price: z.number().nullable(),
      })
    ),
  }),
});

const AddMutation = `
  mutation($input: AddProductToStorefrontInput!) {
    addProductToStorefront(input: $input) {
      storefrontCode
      productAssigned
      variants { variantId name sku assigned price }
    }
  }
`;

const SetMutation = `
  mutation($input: SetStorefrontPricesInput!) {
    setStorefrontPrices(input: $input) {
      storefrontCode
      productAssigned
      variants { variantId name sku assigned price }
    }
  }
`;

const SetResultSchema = z.object({
  setStorefrontPrices: MembershipSchema.shape.addProductToStorefront,
});

const MembershipsQuery = `
  query($productId: ID!) {
    storefrontMemberships(productId: $productId) {
      storefrontCode
      productAssigned
      variants { variantId sku assigned price }
    }
  }
`;

let server: IntegrationServer;
let eurChannelId: number;
let huChannelId: number;
let productId: string;
let variantIds: string[];
let otherProductId: string;
let otherProductVariantId: string;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });

  const connection = server.app.get(TransactionalConnection);
  const requestContextService = server.app.get(RequestContextService);
  const adminCtx = await requestContextService.create({ apiType: "admin" });
  const channels = await connection.getRepository(adminCtx, Channel).find();
  const eurChannel = channels.find((channel) => channel.code === STOREFRONTS.eur.channel.code);
  const huChannel = channels.find((channel) => channel.code === STOREFRONTS.hu.channel.code);

  if (eurChannel === undefined || huChannel === undefined) {
    throw new Error("Both storefronts must be provisioned for this test");
  }

  eurChannelId = Number(eurChannel.id);
  huChannelId = Number(huChannel.id);

  const created = await createReadyMadeProduct(
    "M11 késztermék",
    "m11-kesztermek",
    [
      { sku: "m11-kesz-a", option: "40", price: 15_000 },
      { sku: "m11-kesz-b", option: "41", price: 22_500 },
    ],
    ["42"]
  );

  productId = created.productId;
  variantIds = created.variantIds;

  const other = await createReadyMadeProduct("M11 másik", "m11-masik", [
    { sku: "m11-masik-a", option: "egy", price: 9900 },
  ]);

  otherProductId = other.productId;

  const otherVariant = other.variantIds[0];

  if (otherVariant === undefined) {
    throw new Error("The second product must have a variant");
  }

  otherProductVariantId = otherVariant;
});

afterAll(async () => {
  await server.stop();
});

describe("addProductToStorefront", () => {
  it("creates the product in no storefront", async () => {
    const memberships = await run(
      server.admin,
      MembershipsQuery,
      { productId },
      MembershipsResultSchema
    );

    expect(memberships.storefrontMemberships).toEqual([
      expect.objectContaining({ storefrontCode: "hu", productAssigned: false }),
      expect.objectContaining({ storefrontCode: "eur", productAssigned: false }),
    ]);
  });

  it("adds the product to HU at the typed HUF prices, whichever channel is active", async () => {
    server.admin.setChannelToken(EUR_CHANNEL_TOKEN);

    try {
      const result = await run(
        server.admin,
        AddMutation,
        {
          input: {
            productId,
            storefrontCode: "hu",
            prices: [
              { variantId: variantIds[0], price: 15_000 },
              { variantId: variantIds[1], price: 22_500 },
            ],
          },
        },
        MembershipSchema
      );

      expect(result.addProductToStorefront.productAssigned).toBe(true);
    } finally {
      server.admin.setChannelToken(STOREFRONTS.hu.channel.token);
    }

    const shop = server.newShopSession();
    const { product } = await run(
      shop,
      `query($id: ID!) { product(id: $id) { variants { sku priceWithTax } } }`,
      { id: productId },
      z.object({
        product: z.object({
          variants: z.array(z.object({ sku: z.string(), priceWithTax: z.number() })),
        }),
      })
    );

    expect(product.variants).toEqual(
      expect.arrayContaining([
        { sku: "m11-kesz-a", priceWithTax: 15_000 },
        { sku: "m11-kesz-b", priceWithTax: 22_500 },
      ])
    );
  });

  it("assigns the product and its variants and writes the typed EUR prices in one transaction", async () => {
    const result = await run(
      server.admin,
      AddMutation,
      {
        input: {
          productId,
          storefrontCode: "eur",
          prices: [
            { variantId: variantIds[0], price: 1999 },
            { variantId: variantIds[1], price: 4500 },
          ],
        },
      },
      MembershipSchema
    );

    expect(result.addProductToStorefront.productAssigned).toBe(true);
    expect(result.addProductToStorefront.variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sku: "m11-kesz-a", assigned: true, price: 1999 }),
        expect.objectContaining({ sku: "m11-kesz-b", assigned: true, price: 4500 }),
      ])
    );

    const rows = await variantPriceRows(variantIds);

    expect(rows).toContainEqual({ channelId: eurChannelId, currencyCode: "EUR", price: 1999 });
    expect(rows).toContainEqual({ channelId: eurChannelId, currencyCode: "EUR", price: 4500 });
    expect(rows).toContainEqual({
      channelId: huChannelId,
      currencyCode: "HUF",
      price: 15_000,
    });
    expect(rows).toContainEqual({
      channelId: huChannelId,
      currencyCode: "HUF",
      price: 22_500,
    });
  });

  it("sells at the typed price in the EUR storefront", async () => {
    const shop = server.newShopSession();
    shop.setChannelToken(EUR_CHANNEL_TOKEN);

    const { product } = await run(
      shop,
      `query($id: ID!) {
        product(id: $id) { variants { sku price } }
      }`,
      { id: productId },
      z.object({
        product: z
          .object({ variants: z.array(z.object({ sku: z.string(), price: z.number() })) })
          .nullable(),
      })
    );

    if (product === null) {
      throw new Error("The product must be visible in the EUR storefront");
    }

    expect(product.variants).toContainEqual({ sku: "m11-kesz-a", price: 1999 });
  });

  it("shows a photo uploaded in the default channel in every storefront the product is in", async () => {
    const uploaded: unknown = await server.supersetAdmin.fileUploadMutation({
      mutation: gql`
        mutation CreatePhotoInt($input: [CreateAssetInput!]!) {
          createAssets(input: $input) {
            ... on Asset {
              id
            }
          }
        }
      `,
      filePaths: [path.resolve(import.meta.dirname, "assets", "photo.png")],
      mapVariables: () => ({ input: [{ file: null }] }),
    });
    const assetId = z
      .object({ createAssets: z.tuple([z.object({ id: z.string() })]) })
      .parse(uploaded).createAssets[0].id;

    await run(
      server.supersetAdmin,
      `mutation($input: UpdateProductInput!) { updateProduct(input: $input) { id } }`,
      { input: { id: productId, featuredAssetId: assetId, assetIds: [assetId] } },
      z.unknown()
    );

    for (const token of [STOREFRONTS.hu.channel.token, EUR_CHANNEL_TOKEN]) {
      const shop = server.newShopSession();

      shop.setChannelToken(token);

      await expect
        .poll(
          async () => {
            const { product } = await run(
              shop,
              `query($id: ID!) { product(id: $id) { featuredAsset { id } assets { id } } }`,
              { id: productId },
              z.object({
                product: z.object({
                  featuredAsset: z.object({ id: z.string() }).nullable(),
                  assets: z.array(z.object({ id: z.string() })),
                }),
              })
            );

            return product;
          },
          { timeout: 10_000 }
        )
        .toEqual({ featuredAsset: { id: assetId }, assets: [{ id: assetId }] });
    }
  });

  it("assigns the variants' option groups to the storefront channel", async () => {
    const connection = server.app.get(TransactionalConnection);
    const adminCtx = await server.app.get(RequestContextService).create({ apiType: "admin" });
    const group = await connection
      .getRepository(adminCtx, ProductOptionGroup)
      .findOne({ where: { code: "m11-kesztermek-meret" }, relations: { channels: true } });

    if (group === null) {
      throw new Error("The fixture product must have an option group");
    }

    expect(group.channels.map((channel) => Number(channel.id))).toContain(eurChannelId);

    const variant = await loadVariant(Number(variantIds[0]));

    expect(variant.options).toHaveLength(1);
  });

  it("refuses a product that is already fully in the storefront", async () => {
    await expect(
      run(
        server.admin,
        AddMutation,
        {
          input: {
            productId,
            storefrontCode: "eur",
            prices: [{ variantId: variantIds[0], price: 1999 }],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("már benne van");
  });

  it("keeps a variant created later out of every storefront until the dialog adds it", async () => {
    const unusedOption = await optionIdNamed(productId, "42");
    const created = await run(
      server.supersetAdmin,
      `mutation($input: [CreateProductVariantInput!]!) {
        createProductVariants(input: $input) { id }
      }`,
      {
        input: [
          {
            productId,
            translations: [{ languageCode: "hu", name: "M11 késztermék C" }],
            sku: "m11-kesz-c",
            price: 31_000,
            optionIds: [unusedOption],
          },
        ],
      },
      z.object({ createProductVariants: z.tuple([z.object({ id: z.string() })]) })
    );
    const thirdVariantId = created.createProductVariants[0].id;
    const rowsAfterCreation = await variantPriceRows([thirdVariantId]);

    expect(rowsAfterCreation).not.toContainEqual(
      expect.objectContaining({ channelId: eurChannelId, currencyCode: "EUR" })
    );
    expect(rowsAfterCreation).not.toContainEqual(
      expect.objectContaining({ channelId: huChannelId })
    );

    const memberships = await run(
      server.admin,
      MembershipsQuery,
      { productId },
      MembershipsResultSchema
    );
    const eur = memberships.storefrontMemberships.find((entry) => entry.storefrontCode === "eur");

    if (eur === undefined) {
      throw new Error("The EUR membership must be reported");
    }

    expect(eur.productAssigned).toBe(true);
    expect(eur.variants).toContainEqual(
      expect.objectContaining({ sku: "m11-kesz-c", assigned: false, price: null })
    );
    expect(
      memberships.storefrontMemberships.find((entry) => entry.storefrontCode === "hu")?.variants
    ).toContainEqual(expect.objectContaining({ sku: "m11-kesz-c", assigned: false, price: null }));

    await expect(
      run(
        server.admin,
        AddMutation,
        {
          input: {
            productId,
            storefrontCode: "eur",
            prices: [
              { variantId: variantIds[0], price: 1999 },
              { variantId: thirdVariantId, price: 3900 },
            ],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("már az áruházban van");

    const result = await run(
      server.admin,
      AddMutation,
      {
        input: {
          productId,
          storefrontCode: "eur",
          prices: [{ variantId: thirdVariantId, price: 3900 }],
        },
      },
      MembershipSchema
    );

    expect(result.addProductToStorefront.variants).toContainEqual(
      expect.objectContaining({ sku: "m11-kesz-c", assigned: true, price: 3900 })
    );

    const rowsAfterAdd = await variantPriceRows([...variantIds, thirdVariantId]);

    expect(rowsAfterAdd).toContainEqual({
      channelId: eurChannelId,
      currencyCode: "EUR",
      price: 1999,
    });
    expect(rowsAfterAdd).toContainEqual({
      channelId: eurChannelId,
      currencyCode: "EUR",
      price: 4500,
    });
    expect(rowsAfterAdd).toContainEqual({
      channelId: eurChannelId,
      currencyCode: "EUR",
      price: 3900,
    });

    await run(
      server.admin,
      AddMutation,
      {
        input: {
          productId,
          storefrontCode: "hu",
          prices: [{ variantId: thirdVariantId, price: 31_000 }],
        },
      },
      MembershipSchema
    );
  });

  it("fails the variant creation when the variant cannot be kept out of a storefront", async () => {
    const created = await createReadyMadeProduct(
      "M11 hibás változat",
      "m11-hibas-valtozat",
      [{ sku: "m11-hibas-a", option: "egy", price: 12_000 }],
      ["ketto"]
    );
    const firstVariantId = created.variantIds[0];

    await run(
      server.admin,
      AddMutation,
      {
        input: {
          productId: created.productId,
          storefrontCode: "eur",
          prices: [{ variantId: firstVariantId, price: 1200 }],
        },
      },
      MembershipSchema
    );

    const unusedOption = await optionIdNamed(created.productId, "ketto");
    const removal = vi
      .spyOn(server.app.get(ProductVariantService), "removeProductVariantsFromChannel")
      .mockRejectedValueOnce(new Error("A csatorna nem elérhető"));

    try {
      await expect(
        run(
          server.supersetAdmin,
          `mutation($input: [CreateProductVariantInput!]!) {
            createProductVariants(input: $input) { id }
          }`,
          {
            input: [
              {
                productId: created.productId,
                translations: [{ languageCode: "hu", name: "M11 hibás változat B" }],
                sku: "m11-hibas-b",
                price: 18_000,
                optionIds: [unusedOption],
              },
            ],
          },
          z.unknown()
        )
      ).rejects.toThrow("A csatorna nem elérhető");
    } finally {
      removal.mockRestore();
    }

    const leftovers = await run(
      server.supersetAdmin,
      `query {
        productVariants(options: { filter: { sku: { eq: "m11-hibas-b" } } }) { totalItems }
      }`,
      {},
      z.object({ productVariants: z.object({ totalItems: z.number() }) })
    );

    expect(leftovers.productVariants.totalItems).toBe(0);
  });

  it("refuses an unknown storefront code", async () => {
    await expect(
      run(
        server.admin,
        AddMutation,
        { input: { productId, storefrontCode: "sk", prices: [] } },
        z.unknown()
      )
    ).rejects.toThrow("Ismeretlen áruház");
  });

  it("refuses a missing price and a foreign variant id", async () => {
    const other = await createReadyMadeProduct("M11 hiányos", "m11-hianyos", [
      { sku: "m11-hianyos-a", option: "kicsi", price: 12_000 },
      { sku: "m11-hianyos-b", option: "nagy", price: 13_000 },
    ]);

    await expect(
      run(
        server.admin,
        AddMutation,
        {
          input: {
            productId: other.productId,
            storefrontCode: "eur",
            prices: [{ variantId: other.variantIds[0], price: 2500 }],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("árát is meg kell adni");

    await expect(
      run(
        server.admin,
        AddMutation,
        {
          input: {
            productId: other.productId,
            storefrontCode: "eur",
            prices: [
              { variantId: other.variantIds[0], price: 2500 },
              { variantId: otherProductVariantId, price: 100 },
            ],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("nem ehhez a termékhez tartozik");
  });

  it("refuses a negative price", async () => {
    const other = await createReadyMadeProduct("M11 negatív", "m11-negativ", [
      { sku: "m11-negativ-a", option: "kicsi", price: 12_000 },
    ]);

    await expect(
      run(
        server.admin,
        AddMutation,
        {
          input: {
            productId: other.productId,
            storefrontCode: "eur",
            prices: [{ variantId: other.variantIds[0], price: -1 }],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow();
  });

  it("refuses a definition product with a pointer to the editor", async () => {
    await run(
      server.supersetAdmin,
      `mutation($definition: JSON!, $name: String!) {
        createProductDefinition(definition: $definition, name: $name) { productId }
      }`,
      { definition: definitionWithEurPrice("m11-definicio"), name: "M11 definíció" },
      z.unknown()
    );

    const nativeProductId = await waitForDefinitionSync("m11-definicio");

    await expect(
      run(
        server.admin,
        AddMutation,
        {
          input: {
            productId: String(nativeProductId),
            storefrontCode: "eur",
            prices: [],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("a definíció szerkesztőjében");
  });
});

describe("setStorefrontPrices", () => {
  it("lists the HU storefront first, with the typed HU prices", async () => {
    const memberships = await run(
      server.admin,
      MembershipsQuery,
      { productId },
      MembershipsResultSchema
    );

    expect(memberships.storefrontMemberships.map((entry) => entry.storefrontCode)).toEqual([
      "hu",
      "eur",
    ]);

    const hu = memberships.storefrontMemberships[0];

    if (hu === undefined) {
      throw new Error("The HU membership must be reported");
    }

    expect(hu.productAssigned).toBe(true);
    expect(hu.variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sku: "m11-kesz-a", assigned: true, price: 15_000 }),
        expect.objectContaining({ sku: "m11-kesz-b", assigned: true, price: 22_500 }),
        expect.objectContaining({ sku: "m11-kesz-c", assigned: true, price: 31_000 }),
      ])
    );
  });

  it("changes the HU price and the shop API sells at it, leaving the EUR price alone", async () => {
    const result = await run(
      server.admin,
      SetMutation,
      {
        input: {
          productId,
          storefrontCode: "hu",
          prices: [{ variantId: variantIds[0], price: 17_500 }],
        },
      },
      SetResultSchema
    );

    expect(result.setStorefrontPrices.variants).toContainEqual(
      expect.objectContaining({ sku: "m11-kesz-a", assigned: true, price: 17_500 })
    );

    const rows = await variantPriceRows(variantIds);

    expect(rows).toContainEqual({ channelId: huChannelId, currencyCode: "HUF", price: 17_500 });
    expect(rows).toContainEqual({ channelId: eurChannelId, currencyCode: "EUR", price: 1999 });

    const shop = server.newShopSession();

    const { product } = await run(
      shop,
      `query($id: ID!) {
        product(id: $id) { variants { sku priceWithTax } }
      }`,
      { id: productId },
      z.object({
        product: z
          .object({
            variants: z.array(z.object({ sku: z.string(), priceWithTax: z.number() })),
          })
          .nullable(),
      })
    );

    if (product === null) {
      throw new Error("A terméknek el kell kelleni a HU áruházban.");
    }

    expect(product.variants).toContainEqual({ sku: "m11-kesz-a", priceWithTax: 17_500 });
  });

  it("changes the EUR price from the default channel, leaving the HU price alone", async () => {
    const result = await run(
      server.supersetAdmin,
      SetMutation,
      {
        input: {
          productId,
          storefrontCode: "eur",
          prices: [{ variantId: variantIds[0], price: 2499 }],
        },
      },
      SetResultSchema
    );

    expect(result.setStorefrontPrices.variants).toContainEqual(
      expect.objectContaining({ sku: "m11-kesz-a", assigned: true, price: 2499 })
    );

    const rows = await variantPriceRows(variantIds);

    expect(rows).toContainEqual({ channelId: eurChannelId, currencyCode: "EUR", price: 2499 });
    expect(rows).toContainEqual({ channelId: huChannelId, currencyCode: "HUF", price: 17_500 });
  });

  it("refuses a variant the storefront's channel does not carry, and an empty price list", async () => {
    await expect(
      run(
        server.admin,
        SetMutation,
        {
          input: {
            productId: otherProductId,
            storefrontCode: "eur",
            prices: [{ variantId: otherProductVariantId, price: 2500 }],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("nincs a(z) EUR áruházban");

    await expect(
      run(
        server.admin,
        SetMutation,
        { input: { productId: otherProductId, storefrontCode: "eur", prices: [] } },
        z.unknown()
      )
    ).rejects.toThrow("legalább egy árat");
  });

  it("refuses a definition product with a pointer to the editor", async () => {
    await run(
      server.supersetAdmin,
      `mutation($definition: JSON!, $name: String!) {
        createProductDefinition(definition: $definition, name: $name) { productId }
      }`,
      { definition: definitionWithEurPrice("m11-definicio-k2"), name: "M11 definíció 2" },
      z.unknown()
    );

    const nativeProductId = await waitForDefinitionSync("m11-definicio-k2");

    await expect(
      run(
        server.admin,
        SetMutation,
        {
          input: {
            productId: String(nativeProductId),
            storefrontCode: "eur",
            prices: [],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("a definíció szerkesztőjében");
  });
});

describe("removeProductFromStorefront", () => {
  const RemoveMutation = `
    mutation($input: ProductStorefrontInput!) {
      removeProductFromStorefront(input: $input) { storefrontCode productAssigned }
    }
  `;

  it("refuses a product the storefront does not sell", async () => {
    await expect(
      run(
        server.admin,
        RemoveMutation,
        { input: { productId: otherProductId, storefrontCode: "eur" } },
        z.unknown()
      )
    ).rejects.toThrow("nincs a(z) EUR áruházban");
  });

  it("takes the product and its EUR prices out of the EUR storefront, leaving HU alone", async () => {
    const result = await run(
      server.admin,
      RemoveMutation,
      { input: { productId, storefrontCode: "eur" } },
      z.object({
        removeProductFromStorefront: z.object({
          storefrontCode: z.literal("eur"),
          productAssigned: z.literal(false),
        }),
      })
    );

    expect(result.removeProductFromStorefront.productAssigned).toBe(false);

    const rows = await variantPriceRows(variantIds);

    expect(rows).not.toContainEqual(expect.objectContaining({ channelId: eurChannelId }));
    expect(rows).toContainEqual({ channelId: huChannelId, currencyCode: "HUF", price: 17_500 });

    const shop = server.newShopSession();
    shop.setChannelToken(EUR_CHANNEL_TOKEN);

    const { product } = await run(
      shop,
      `query($id: ID!) { product(id: $id) { id } }`,
      { id: productId },
      z.object({ product: z.null() })
    );

    expect(product).toBeNull();
  });
});

const MembershipsResultSchema = z.object({
  storefrontMemberships: z.array(
    z.object({
      storefrontCode: z.string(),
      productAssigned: z.boolean(),
      variants: z.array(
        z.object({
          variantId: z.string(),
          sku: z.string(),
          assigned: z.boolean(),
          price: z.number().nullable(),
        })
      ),
    })
  ),
});

async function createReadyMadeProduct(
  name: string,
  slug: string,
  variants: Array<{ sku: string; option: string; price: number }>,
  extraOptions: readonly string[] = []
): Promise<{ productId: string; variantIds: string[] }> {
  const product = await run(
    server.supersetAdmin,
    `mutation($input: CreateProductInput!) {
      createProduct(input: $input) { id }
    }`,
    {
      input: {
        translations: [{ languageCode: "hu", name, slug, description: "" }],
      },
    },
    z.object({ createProduct: z.object({ id: z.string() }) })
  );

  const optionNames = [...variants.map((variant) => variant.option), ...extraOptions];
  const group = await run(
    server.supersetAdmin,
    `mutation($input: CreateProductOptionGroupInput!) {
      createProductOptionGroup(input: $input) { id options { id } }
    }`,
    {
      input: {
        code: `${slug}-meret`,
        translations: [{ languageCode: "hu", name: "Méret" }],
        options: optionNames.map((name, at) => ({
          code: `${slug}-o${at + 1}`,
          translations: [{ languageCode: "hu", name }],
        })),
      },
    },
    z.object({
      createProductOptionGroup: z.object({
        id: z.string(),
        options: z.array(z.object({ id: z.string() })).min(1),
      }),
    })
  );

  await run(
    server.supersetAdmin,
    `mutation($productId: ID!, $optionGroupId: ID!) {
      addOptionGroupToProduct(productId: $productId, optionGroupId: $optionGroupId) { id }
    }`,
    { productId: product.createProduct.id, optionGroupId: group.createProductOptionGroup.id },
    z.unknown()
  );

  const optionIds = group.createProductOptionGroup.options.map((option) => option.id);
  const created = await run(
    server.supersetAdmin,
    `mutation($input: [CreateProductVariantInput!]!) {
      createProductVariants(input: $input) { id }
    }`,
    {
      input: variants.map((variant, at) => ({
        productId: product.createProduct.id,
        translations: [{ languageCode: "hu", name: variant.sku }],
        sku: variant.sku,
        price: variant.price,
        optionIds: [optionIds[at]],
      })),
    },
    z.object({ createProductVariants: z.array(z.object({ id: z.string() })) })
  );

  return {
    productId: product.createProduct.id,
    variantIds: created.createProductVariants.map((variant) => variant.id),
  };
}

async function variantPriceRows(
  ids: readonly string[]
): Promise<Array<{ channelId: number; currencyCode: string; price: number }>> {
  const rows: Array<{ channelId: number; currencyCode: string; price: number }> = [];

  for (const id of ids) {
    const variant = await loadVariant(Number(id));

    rows.push(
      ...variant.productVariantPrices.map((row) => ({
        channelId: row.channelId,
        currencyCode: row.currencyCode,
        price: row.price,
      }))
    );
  }

  return rows;
}

interface LoadedVariant {
  productVariantPrices: Array<{ channelId: number; currencyCode: string; price: number }>;
  options: Array<{ id: number; groupId: number }>;
}

async function loadVariant(id: number): Promise<LoadedVariant> {
  const connection = server.app.get(TransactionalConnection);
  const requestContextService = server.app.get(RequestContextService);
  const adminCtx = await requestContextService.create({ apiType: "admin" });
  const variant = await connection.getRepository(adminCtx, ProductVariant).findOne({
    where: { id },
    relations: { productVariantPrices: true, options: true },
  });

  if (variant === null) {
    throw new Error(`Variant not found: ${id}`);
  }

  return {
    productVariantPrices: variant.productVariantPrices.map((row) => ({
      channelId: Number(row.channelId),
      currencyCode: row.currencyCode,
      price: row.price,
    })),
    options: variant.options.map((option) => ({
      id: Number(option.id),
      groupId: Number(option.groupId),
    })),
  };
}

async function optionIdNamed(id: string, name: string): Promise<string> {
  const options = await run(
    server.supersetAdmin,
    `query($id: ID!) {
      product(id: $id) { optionGroups { options { id name } } }
    }`,
    { id },
    z.object({
      product: z.object({
        optionGroups: z.array(
          z.object({ options: z.array(z.object({ id: z.string(), name: z.string() })) })
        ),
      }),
    })
  );
  const option = options.product.optionGroups
    .flatMap((group) => group.options)
    .find((entry) => entry.name === name);

  if (option === undefined) {
    throw new Error(`The fixture product must carry the ${name} option`);
  }

  return option.id;
}

function definitionWithEurPrice(id: string): StoredProductDefinitionInput {
  return {
    id,
    basePrice: { hu: 9000, eur: 650 },
    pricing: { kind: "unit" },
    fields: [],
    forbiddenMaterialCombinations: [],
  };
}

async function waitForDefinitionSync(definitionId: string): Promise<number> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { productDefinition } = await run(
      server.admin,
      `query($productId: String!) {
        productDefinition(productId: $productId) { nativeProductId syncState syncError }
      }`,
      { productId: definitionId },
      z.object({
        productDefinition: z.object({
          nativeProductId: z.number().nullable(),
          syncState: z.string(),
          syncError: z.string().nullable(),
        }),
      })
    );

    if (productDefinition.syncState === "failed") {
      throw new Error(productDefinition.syncError ?? "Sync failed");
    }

    if (productDefinition.syncState === "synced" && productDefinition.nativeProductId !== null) {
      return productDefinition.nativeProductId;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("The definition sync did not finish in time.");
}
