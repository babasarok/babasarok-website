/**
 * Seam: the definition sync's channel assignment and native variant prices
 * versus Vendure's per-channel product and price rows.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Channel,
  ChannelService,
  CurrencyCode,
  idsAreEqual,
  Product,
  TransactionalConnection,
} from "@vendure/core";
import type { RequestContext } from "@vendure/core";
import { RequestContextService } from "@vendure/core";
import type { StoredProductDefinitionInput } from "../src/shared/product-definition/stored";
import { STOREFRONTS } from "../src/shared/storefront";
import { run, startServer, type IntegrationServer } from "./harness";

const PRODUCT_ID = "m9-storefront-sync";

const DefinitionSyncSchema = z.object({
  productDefinition: z.object({
    nativeProductId: z.number().nullable(),
    syncState: z.string(),
    syncError: z.string().nullable(),
  }),
});

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: "m9-eur-sync-integration-token" });
});

afterAll(async () => {
  await server.stop();
});

describe("per-storefront definition sync", () => {
  it("assigns and prices complete EUR definitions, then removes incomplete ones", async () => {
    const connection = server.app.get(TransactionalConnection);
    const requestContextService = server.app.get(RequestContextService);
    const channelService = server.app.get(ChannelService);
    const adminCtx = await requestContextService.create({ apiType: "admin" });
    const defaultChannel = await channelService.getDefaultChannel(adminCtx);
    const eurChannel = await connection.getRepository(adminCtx, Channel).findOne({
      where: { code: STOREFRONTS.eur.channel.code },
    });

    if (eurChannel === null) {
      throw new Error("The EUR channel must be provisioned for this test");
    }

    await run(
      server.admin,
      `mutation($definition: JSON!, $name: String!) {
        createProductDefinition(definition: $definition, name: $name) { productId }
      }`,
      { definition: pricedDefinition(9000, 650), name: "M9 EUR ár" },
      z.unknown()
    );

    const firstSync = await waitForSync(PRODUCT_ID);

    if (firstSync.nativeProductId === null) {
      throw new Error("The definition sync must create its native product");
    }

    let product = await loadProduct(adminCtx, firstSync.nativeProductId);
    let variant = product.variants.at(0);

    if (variant === undefined) {
      throw new Error("The definition sync must create one native variant");
    }

    expect(product.channels.some((channel) => idsAreEqual(channel.id, eurChannel.id))).toBe(true);
    expect(variant.productVariantPrices).toContainEqual(
      expect.objectContaining({
        channelId: defaultChannel.id,
        currencyCode: CurrencyCode.HUF,
        price: 9000,
      })
    );
    expect(variant.productVariantPrices).toContainEqual(
      expect.objectContaining({
        channelId: eurChannel.id,
        currencyCode: CurrencyCode.EUR,
        price: 650,
      })
    );

    await updateDefinition(incompleteDefinition(10_000));
    const secondSync = await waitForSync(PRODUCT_ID);

    expect(secondSync.syncState).toBe("synced");

    product = await loadProduct(adminCtx, firstSync.nativeProductId);
    variant = product.variants.at(0);

    if (variant === undefined) {
      throw new Error("The definition's native variant must remain in HU");
    }

    expect(product.channels.some((channel) => idsAreEqual(channel.id, eurChannel.id))).toBe(false);
    expect(variant.productVariantPrices).not.toContainEqual(
      expect.objectContaining({ channelId: eurChannel.id, currencyCode: CurrencyCode.EUR })
    );
    expect(variant.productVariantPrices).toContainEqual(
      expect.objectContaining({
        channelId: defaultChannel.id,
        currencyCode: CurrencyCode.HUF,
        price: 10_000,
      })
    );
  });
});

async function waitForSync(
  productId: string
): Promise<z.output<typeof DefinitionSyncSchema>["productDefinition"]> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { productDefinition } = await run(
      server.admin,
      `query($productId: String!) {
        productDefinition(productId: $productId) { nativeProductId syncState syncError }
      }`,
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

async function loadProduct(ctx: RequestContext, id: number): Promise<Product> {
  const product = await server.app
    .get(TransactionalConnection)
    .getRepository(ctx, Product)
    .findOne({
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

async function updateDefinition(definition: unknown): Promise<void> {
  await run(
    server.admin,
    `mutation($productId: String!, $definition: JSON!) {
      updateProductDefinition(productId: $productId, definition: $definition) { productId }
    }`,
    { productId: PRODUCT_ID, definition },
    z.unknown()
  );
}

function pricedDefinition(hungarian: number, eur: number): StoredProductDefinitionInput {
  return {
    id: PRODUCT_ID,
    basePrice: { hu: hungarian, eur },
    pricing: { kind: "unit" },
    fields: [],
    forbiddenMaterialCombinations: [],
  };
}

function incompleteDefinition(hungarian: number): StoredProductDefinitionInput {
  return {
    id: PRODUCT_ID,
    basePrice: { hu: hungarian },
    pricing: { kind: "unit" },
    fields: [],
    forbiddenMaterialCombinations: [],
  };
}
