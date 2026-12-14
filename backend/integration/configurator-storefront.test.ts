/**
 * Seam: the owner's configurator storefront card actions (the add/remove
 * mutations) and the definition update block versus the sync's
 * price-write-only duty and Vendure's channel membership and
 * `ProductVariantPrice` rows (ADR 0022 decision 9, ADR 0025): a new product
 * is in no storefront, membership — HU's included — is the owner's act, the
 * sync only rewrites the prices of the storefronts the product is in, and an
 * assigned product's definition can never drift EUR-incomplete.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Channel,
  ConfigService,
  CurrencyCode,
  idsAreEqual,
  Product,
  ProductService,
  ProductVariantService,
  RequestContextService,
  TransactionalConnection,
  type ProductVariant,
} from "@vendure/core";
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import type { StoredProductDefinitionInput } from "../src/shared/product-definition/stored";
import { STOREFRONTS } from "../src/shared/storefront";
import { superadminContext } from "../src/plugins/product/system-context";
import { run, startServer, type IntegrationServer } from "./harness";

const COMPLETE_ID = "m17-configurator-assign";
const INCOMPLETE_ID = "m17-configurator-incomplete";
const SOFT_DELETED_VARIANT_ID = "m17-soft-deleted-variant";
const LENGTH_ID = "m17-configurator-length";

const MembershipGraph = z.object({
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
});

const AssignMutation = `
  mutation($input: ProductStorefrontInput!) {
    assignConfiguratorToStorefront(input: $input) {
      storefrontCode
      productAssigned
      variants { variantId sku assigned price }
    }
  }
`;

const RemoveMutation = `
  mutation($input: ProductStorefrontInput!) {
    removeProductFromStorefront(input: $input) {
      storefrontCode
      productAssigned
      variants { variantId sku assigned price }
    }
  }
`;

const DefinitionSyncSchema = z.object({
  productDefinition: z.object({
    nativeProductId: z.number().nullable(),
    syncState: z.string(),
    syncError: z.string().nullable(),
  }),
});

const StoredPricesSchema = z.object({
  productDefinition: z
    .object({
      definition: z.object({
        basePrice: z.object({ hu: z.number(), eur: z.number().optional() }),
      }),
    })
    .nullable(),
});

const DEFINITION_STATE = `query($productId: String!) {
  productDefinition(productId: $productId) { nativeProductId syncState syncError }
}`;

const DEFINITION_PRICES = `query($productId: String!) {
  productDefinition(productId: $productId) { definition }
}`;

const CREATE_DEFINITION = `mutation($definition: JSON!, $name: String!) {
  createProductDefinition(definition: $definition, name: $name) { productId }
}`;

const UPDATE_DEFINITION = `mutation($productId: String!, $definition: JSON!) {
  updateProductDefinition(productId: $productId, definition: $definition) { productId }
}`;

const RENAME_PRODUCT = `mutation($id: ID!, $name: String!) {
  updateProduct(input: { id: $id, translations: [{ languageCode: hu, name: $name }] }) { id }
}`;

let server: IntegrationServer;
let eurChannelId: number;
let huChannelId: number;
let defaultChannelId: number;

beforeAll(async () => {
  server = await startServer();

  const connection = server.app.get(TransactionalConnection);
  const requestContextService = server.app.get(RequestContextService);
  const adminCtx = await requestContextService.create({ apiType: "admin" });
  const channels = await connection.getRepository(adminCtx, Channel).find();
  const eurChannel = channels.find((channel) => channel.code === STOREFRONTS.eur.channel.code);
  const huChannel = channels.find((channel) => channel.code === STOREFRONTS.hu.channel.code);
  const defaultChannel = channels.find((channel) => channel.code === DEFAULT_CHANNEL_CODE);

  if (eurChannel === undefined || huChannel === undefined || defaultChannel === undefined) {
    throw new Error("Both storefronts must be provisioned for this test");
  }

  eurChannelId = Number(eurChannel.id);
  huChannelId = Number(huChannel.id);
  defaultChannelId = Number(defaultChannel.id);
});

afterAll(async () => {
  await server.stop();
});

describe("configurator storefront assignment", () => {
  it("creates the product in no storefront, the HU price on the default channel's row", async () => {
    await createDefinition(COMPLETE_ID, "M17 Konfigurátor", { hu: 9000, eur: 650 }, true);
    const state = await waitForSync(COMPLETE_ID);
    const product = await loadProduct(requireNativeId(state.nativeProductId));

    expect(state.syncState).toBe("synced");
    expect(inChannel(product, huChannelId)).toBe(false);
    expect(inEurChannel(product)).toBe(false);
    expect(huPriceOf(product)).toBeNull();
    expect(eurPriceOf(product)).toBeNull();
    expect(defaultPriceOf(product)).toBe(9000);
  });

  it("adds the product to the HU storefront at the definition's HU price", async () => {
    const nativeProductId = await nativeIdOf(COMPLETE_ID);
    const result = await run(
      server.admin,
      AssignMutation,
      { input: { productId: String(nativeProductId), storefrontCode: "hu" } },
      z.object({ assignConfiguratorToStorefront: MembershipGraph })
    );

    expect(result.assignConfiguratorToStorefront).toMatchObject({
      storefrontCode: "hu",
      productAssigned: true,
    });
    expect(result.assignConfiguratorToStorefront.variants).toEqual([
      expect.objectContaining({ assigned: true, price: 9000 }),
    ]);

    const product = await loadProduct(nativeProductId);

    expect(inChannel(product, huChannelId)).toBe(true);
    expect(inEurChannel(product)).toBe(false);
    expect(huPriceOf(product)).toBe(9000);
  });

  it("assigns the fully priced product and writes the EUR price from the definition", async () => {
    const nativeProductId = await nativeIdOf(COMPLETE_ID);
    const result = await run(
      server.admin,
      AssignMutation,
      { input: { productId: String(nativeProductId), storefrontCode: "eur" } },
      z.object({ assignConfiguratorToStorefront: MembershipGraph })
    );

    expect(result.assignConfiguratorToStorefront).toMatchObject({
      storefrontCode: "eur",
      productAssigned: true,
    });
    expect(result.assignConfiguratorToStorefront.variants).toEqual([
      expect.objectContaining({ assigned: true, price: 650 }),
    ]);

    const product = await loadProduct(nativeProductId);
    const variant = product.variants.at(0);

    expect(inEurChannel(product)).toBe(true);
    expect(variant?.productVariantPrices).toContainEqual(
      expect.objectContaining({
        channelId: eurChannelId,
        currencyCode: CurrencyCode.EUR,
        price: 650,
      })
    );
  });

  it("refuses to assign a product that is already in the storefront", async () => {
    const nativeProductId = await nativeIdOf(COMPLETE_ID);

    await expect(
      run(
        server.admin,
        AssignMutation,
        { input: { productId: String(nativeProductId), storefrontCode: "eur" } },
        z.unknown()
      )
    ).rejects.toThrow("már a(z) EUR áruházban van");
  });

  it("rewrites the EUR price when an assigned product's definition saves", async () => {
    await updateDefinition(COMPLETE_ID, { hu: 11_000, eur: 750 }, true);
    await waitForSync(COMPLETE_ID);

    const product = await loadProduct(await nativeIdOf(COMPLETE_ID));

    expect(eurPriceOf(product)).toBe(750);
    expect(huPriceOf(product)).toBe(11_000);
  });

  it("refuses a definition update that would leave the assigned product EUR-incomplete", async () => {
    await expect(updateDefinition(COMPLETE_ID, { hu: 12_000 }, false)).rejects.toThrow(
      "alapár; Szín (kek, piros)"
    );

    const stored = await run(
      server.admin,
      DEFINITION_PRICES,
      { productId: COMPLETE_ID },
      StoredPricesSchema
    );

    expect(stored.productDefinition?.definition.basePrice.eur).toBe(750);

    const product = await loadProduct(await nativeIdOf(COMPLETE_ID));

    expect(inEurChannel(product)).toBe(true);
  });

  it("removes the product from the storefront and drops the EUR price row", async () => {
    const nativeProductId = await nativeIdOf(COMPLETE_ID);
    const result = await run(
      server.admin,
      RemoveMutation,
      { input: { productId: String(nativeProductId), storefrontCode: "eur" } },
      z.object({ removeProductFromStorefront: MembershipGraph })
    );

    expect(result.removeProductFromStorefront).toMatchObject({
      storefrontCode: "eur",
      productAssigned: false,
    });

    const product = await loadProduct(nativeProductId);

    expect(inEurChannel(product)).toBe(false);
    expect(eurPriceOf(product)).toBeNull();
    expect(inChannel(product, huChannelId)).toBe(true);
  });

  it("removes the product from the HU storefront too, from the default channel", async () => {
    const nativeProductId = await nativeIdOf(COMPLETE_ID);
    const result = await run(
      server.supersetAdmin,
      RemoveMutation,
      { input: { productId: String(nativeProductId), storefrontCode: "hu" } },
      z.object({ removeProductFromStorefront: MembershipGraph })
    );

    expect(result.removeProductFromStorefront.productAssigned).toBe(false);

    const product = await loadProduct(nativeProductId);

    expect(inChannel(product, huChannelId)).toBe(false);
    expect(huPriceOf(product)).toBeNull();
  });

  it("refuses to remove a product the storefront does not sell", async () => {
    await expect(
      run(
        server.admin,
        RemoveMutation,
        { input: { productId: String(await nativeIdOf(COMPLETE_ID)), storefrontCode: "hu" } },
        z.unknown()
      )
    ).rejects.toThrow("nincs a(z) HU áruházban");
  });

  it("saves incomplete pricing while unassigned and keeps the product out of the storefront", async () => {
    await updateDefinition(COMPLETE_ID, { hu: 12_000 }, false);
    const state = await waitForSync(COMPLETE_ID);
    const product = await loadProduct(requireNativeId(state.nativeProductId));

    expect(state.syncState).toBe("synced");
    expect(inEurChannel(product)).toBe(false);
    expect(eurPriceOf(product)).toBeNull();
  });

  it("refuses to assign a definition with missing EUR amounts, naming them", async () => {
    await createDefinition(INCOMPLETE_ID, "M17 Hiányos", { hu: 9000 }, false);
    await waitForSync(INCOMPLETE_ID);

    const nativeProductId = await nativeIdOf(INCOMPLETE_ID);

    await expect(
      run(
        server.admin,
        AssignMutation,
        { input: { productId: String(nativeProductId), storefrontCode: "eur" } },
        z.unknown()
      )
    ).rejects.toThrow("alapár; Szín (kek, piros)");
  });

  it("leaves a hand-assigned product in the channel when its definition prices go missing behind the sync's back", async () => {
    const nativeProductId = await nativeIdOf(COMPLETE_ID);
    const productService = server.app.get(ProductService);
    const adminCtx = await superadminContext({
      connection: server.app.get(TransactionalConnection),
      requestContextService: server.app.get(RequestContextService),
      configService: server.app.get(ConfigService),
    });

    await productService.assignProductsToChannel(adminCtx, {
      productIds: [nativeProductId],
      channelId: eurChannelId,
    });

    await run(
      server.supersetAdmin,
      RENAME_PRODUCT,
      { id: String(nativeProductId), name: "M17 Konfigurátor átnevezve" },
      z.unknown()
    );

    // The rename-triggered sync never marks the definition pending, so there
    // is no state to wait on: poll long enough for a sync that still removed
    // storefront memberships to have run, asserting the product stays.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const product = await loadProduct(nativeProductId);

      expect(inEurChannel(product)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  });

  it("ignores soft-deleted variants when rewriting storefront prices on sync", async () => {
    await createDefinition(SOFT_DELETED_VARIANT_ID, "M17 Törölt változat", { hu: 9000 }, false);
    const created = await waitForSync(SOFT_DELETED_VARIANT_ID);
    const nativeProductId = requireNativeId(created.nativeProductId);

    await run(
      server.admin,
      AssignMutation,
      { input: { productId: String(nativeProductId), storefrontCode: "hu" } },
      z.object({ assignConfiguratorToStorefront: MembershipGraph })
    );

    const beforeDelete = await loadProduct(nativeProductId);
    const originalVariant = liveVariantOf(beforeDelete);

    if (originalVariant === undefined) {
      throw new Error("Expected a live variant before soft-delete");
    }

    const variantService = server.app.get(ProductVariantService);
    const adminCtx = await superadminContext({
      connection: server.app.get(TransactionalConnection),
      requestContextService: server.app.get(RequestContextService),
      configService: server.app.get(ConfigService),
    });

    await variantService.softDelete(adminCtx, originalVariant.id);

    await updateDefinition(SOFT_DELETED_VARIANT_ID, { hu: 10_000 }, false);
    await waitForSync(SOFT_DELETED_VARIANT_ID);

    await updateDefinition(SOFT_DELETED_VARIANT_ID, { hu: 13_000 }, false);
    const synced = await waitForSync(SOFT_DELETED_VARIANT_ID);
    const afterSync = await loadProduct(nativeProductId);

    expect(synced.syncState).toBe("synced");
    expect(huPriceOf(afterSync)).toBe(13_000);
  });

  it("assigns a length-priced product whose source field carries no EUR price", async () => {
    await run(
      server.supersetAdmin,
      CREATE_DEFINITION,
      { definition: lengthDefinitionInput(LENGTH_ID), name: "M17 Méteráru" },
      z.unknown()
    );
    await waitForSync(LENGTH_ID);

    const nativeProductId = await nativeIdOf(LENGTH_ID);
    const result = await run(
      server.admin,
      AssignMutation,
      { input: { productId: String(nativeProductId), storefrontCode: "eur" } },
      z.object({ assignConfiguratorToStorefront: MembershipGraph })
    );

    expect(result.assignConfiguratorToStorefront).toMatchObject({
      storefrontCode: "eur",
      productAssigned: true,
    });
    expect(result.assignConfiguratorToStorefront.variants).toEqual([
      expect.objectContaining({ assigned: true, price: 350 }),
    ]);

    const product = await loadProduct(nativeProductId);

    expect(inEurChannel(product)).toBe(true);
    expect(eurPriceOf(product)).toBe(350);
  });
});

async function createDefinition(
  productId: string,
  name: string,
  basePrice: { hu: number; eur?: number },
  eurOptions: boolean
): Promise<void> {
  await run(
    server.supersetAdmin,
    CREATE_DEFINITION,
    { definition: definitionInput(productId, basePrice, eurOptions), name },
    z.unknown()
  );
}

async function updateDefinition(
  productId: string,
  basePrice: { hu: number; eur?: number },
  eurOptions: boolean
): Promise<unknown> {
  return run(
    server.admin,
    UPDATE_DEFINITION,
    { productId, definition: definitionInput(productId, basePrice, eurOptions) },
    z.unknown()
  );
}

function definitionInput(
  id: string,
  basePrice: { hu: number; eur?: number },
  eurOptions: boolean
): StoredProductDefinitionInput {
  return {
    id,
    basePrice,
    pricing: { kind: "unit" },
    fields: [
      {
        kind: "choice",
        id: "szin",
        label: { hu: "Szín" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kek", label: { hu: "Kék" }, price: eurOptions ? { hu: 0, eur: 100 } : { hu: 0 } },
          {
            id: "piros",
            label: { hu: "Piros" },
            price: eurOptions ? { hu: 200, eur: 250 } : { hu: 200 },
          },
        ],
      },
    ],
    forbiddenMaterialCombinations: [],
  };
}

function lengthDefinitionInput(id: string): StoredProductDefinitionInput {
  return {
    id,
    basePrice: { hu: 5000, eur: 350 },
    pricing: { kind: "length", sourceFieldId: "hossz" },
    fields: [
      {
        kind: "input",
        id: "hossz",
        label: { hu: "Hosszúság" },
        visibility: { kind: "always" },
        required: true,
        price: { hu: 0 },
      },
      {
        kind: "material",
        id: "anyag",
        label: { hu: "Anyag" },
        colorCount: { kind: "fixed", count: 1 },
        options: [
          { materialId: "int-pamut", price: { hu: 500, eur: 25 } },
          { materialId: "int-vaszon", price: { hu: 1500, eur: 60 } },
          { materialId: "int-len", price: { hu: 2500, eur: 95 } },
        ],
      },
    ],
    forbiddenMaterialCombinations: [],
  };
}

async function waitForSync(
  productId: string
): Promise<z.output<typeof DefinitionSyncSchema>["productDefinition"]> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { productDefinition } = await run(
      server.admin,
      DEFINITION_STATE,
      { productId },
      DefinitionSyncSchema
    );

    if (productDefinition.syncState === "failed") {
      throw new Error(productDefinition.syncError ?? `Sync failed: ${productId}`);
    }

    if (productDefinition.syncState === "synced") {
      return productDefinition;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`The definition sync did not finish in time: ${productId}`);
}

async function nativeIdOf(productId: string): Promise<number> {
  const state = await run(server.admin, DEFINITION_STATE, { productId }, DefinitionSyncSchema);

  return requireNativeId(state.productDefinition.nativeProductId);
}

function requireNativeId(nativeProductId: number | null): number {
  if (nativeProductId === null) {
    throw new Error("The definition sync must create its native product");
  }

  return nativeProductId;
}

async function loadProduct(id: number): Promise<Product> {
  const connection = server.app.get(TransactionalConnection);
  const requestContextService = server.app.get(RequestContextService);
  const adminCtx = await requestContextService.create({ apiType: "admin" });
  const product = await connection.getRepository(adminCtx, Product).findOne({
    where: { id },
    relations: {
      channels: true,
      variants: { channels: true, productVariantPrices: true },
    },
  });

  if (product === null) {
    throw new Error(`Native product not found: ${id}`);
  }

  return product;
}

function inEurChannel(product: Product): boolean {
  return inChannel(product, eurChannelId);
}

function inChannel(product: Product, channelId: number): boolean {
  return product.channels.some((channel) => idsAreEqual(channel.id, channelId));
}

function liveVariantOf(product: Product): ProductVariant | undefined {
  return product.variants.find((variant) => variant.deletedAt === null);
}

function defaultPriceOf(product: Product): number | null {
  return (
    liveVariantOf(product)?.productVariantPrices.find(
      (price) =>
        idsAreEqual(price.channelId, defaultChannelId) && price.currencyCode === CurrencyCode.HUF
    )?.price ?? null
  );
}

function eurPriceOf(product: Product): number | null {
  return (
    liveVariantOf(product)?.productVariantPrices.find(
      (price) =>
        idsAreEqual(price.channelId, eurChannelId) && price.currencyCode === CurrencyCode.EUR
    )?.price ?? null
  );
}

function huPriceOf(product: Product): number | null {
  return (
    liveVariantOf(product)?.productVariantPrices.find(
      (price) =>
        idsAreEqual(price.channelId, huChannelId) && price.currencyCode === CurrencyCode.HUF
    )?.price ?? null
  );
}
