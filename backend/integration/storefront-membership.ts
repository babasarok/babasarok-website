/**
 * Putting a fixture product into a storefront the way the owner does, through
 * the storefront card's server calls: products are created in the default
 * channel and sell nowhere until added (ADR 0025).
 */
import { z } from "zod";
import { run, type IntegrationServer } from "./harness";

export type FixtureStorefront = "hu" | "eur";

export async function addConfiguratorToStorefront(
  server: IntegrationServer,
  nativeProductId: number | string,
  storefrontCode: FixtureStorefront
): Promise<void> {
  await run(
    server.supersetAdmin,
    `mutation($input: ProductStorefrontInput!) {
      assignConfiguratorToStorefront(input: $input) { productAssigned }
    }`,
    { input: { productId: String(nativeProductId), storefrontCode } },
    z.object({ assignConfiguratorToStorefront: z.object({ productAssigned: z.literal(true) }) })
  );
}

export async function addReadyMadeToStorefront(
  server: IntegrationServer,
  productId: string,
  storefrontCode: FixtureStorefront,
  prices: Array<{ variantId: string; price: number }>
): Promise<void> {
  await run(
    server.supersetAdmin,
    `mutation($input: AddProductToStorefrontInput!) {
      addProductToStorefront(input: $input) { productAssigned }
    }`,
    { input: { productId, storefrontCode, prices } },
    z.object({ addProductToStorefront: z.object({ productAssigned: z.literal(true) }) })
  );
}
