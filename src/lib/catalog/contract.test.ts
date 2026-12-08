/**
 * Contract test: runs every catalog query document against a live backend and
 * parses the real response with the site's zod schemas, catching drift between
 * the queries/schemas and the shop API (custom fields, visibility rules).
 * Skipped unless CATALOG_CONTRACT_API_URL is set, e.g. against
 * `pnpm -C backend run e2e:server` (http://localhost:4000) or a seeded dev
 * backend: CATALOG_CONTRACT_API_URL=http://localhost:4000 pnpm test
 */
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { HU_SELECTION } from "@/lib/storefront/policy";
import { createShopQuery } from "@/lib/vendure/transport";
import { getCatalog, getMaterial, getMaterials, getProduct, getProducts } from "./index";

const apiUrl = process.env.CATALOG_CONTRACT_API_URL;
const CONTRACT_PRODUCT_ID = "contract-test-product";

const AdminEnvelope = z.object({
  data: z.unknown(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

const SyncedSchema = z.object({
  productDefinition: z.object({
    nativeProductId: z.number().nullable(),
    syncState: z.string(),
    syncError: z.string().nullable(),
  }),
});

async function seedContractProduct(baseUrl: string): Promise<void> {
  let token: string | null = null;

  async function adminGql<Schema extends z.ZodType>(
    query: string,
    variables: Record<string, unknown>,
    schema: Schema
  ): Promise<z.output<Schema>> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Apollo-Require-Preflight": "true",
    };

    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${baseUrl}/admin-api`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
    });
    const issued = response.headers.get("vendure-auth-token");

    if (issued !== null) {
      token = issued;
    }

    const envelope = AdminEnvelope.parse(await response.json());

    if (envelope.errors !== undefined) {
      throw new Error(envelope.errors.map((error) => error.message).join("; "));
    }

    return schema.parse(envelope.data);
  }

  const username = process.env.SUPERADMIN_EMAIL ?? "admin@babasarok.local";
  const password = process.env.SUPERADMIN_PASSWORD ?? "superadmin";

  await adminGql(
    `mutation Login($u: String!, $p: String!) { authenticate(input: { native: { username: $u, password: $p } }) { ... on CurrentUser { id } } }`,
    { u: username, p: password },
    z.unknown()
  );

  try {
    await adminGql(
      `mutation C($definition: JSON!, $name: String!) { createProductDefinition(definition: $definition, name: $name) { productId } }`,
      {
        name: "Contract Product",
        definition: {
          id: CONTRACT_PRODUCT_ID,
          basePrice: { hu: 5000, eur: 1500 },
          pricing: { kind: "unit" },
          forbiddenMaterialCombinations: [],
          fields: [],
        },
      },
      z.unknown()
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("Már létezik")) {
      throw error;
    }
  }

  let nativeProductId: number | null = null;

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const { productDefinition } = await adminGql(
      `query($productId: String!) { productDefinition(productId: $productId) { nativeProductId syncState syncError } }`,
      { productId: CONTRACT_PRODUCT_ID },
      SyncedSchema
    );

    if (productDefinition.syncState === "failed") {
      throw new Error(`Contract product sync failed: ${productDefinition.syncError}`);
    }

    if (productDefinition.syncState === "synced" && productDefinition.nativeProductId !== null) {
      nativeProductId = productDefinition.nativeProductId;
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  if (nativeProductId === null) {
    throw new Error("Contract product did not sync in time.");
  }

  try {
    await adminGql(
      `mutation A($input: ProductStorefrontInput!) { assignConfiguratorToStorefront(input: $input) { storefrontCode } }`,
      { input: { productId: String(nativeProductId), storefrontCode: "hu" } },
      z.unknown()
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("áruházban van")) {
      throw error;
    }
  }
}

describe.skipIf(apiUrl === undefined)("catalog contract against the live shop API", () => {
  const run = createShopQuery({
    fetch: (input, init) => fetch(input, init),
    apiUrl: apiUrl ?? "",
    languageCode: "hu",
    getStorefront: () => Promise.resolve(HU_SELECTION),
  });

  beforeAll(async () => {
    const existing = await getProducts(run);

    if (existing.length === 0 && apiUrl !== undefined) {
      await seedContractProduct(apiUrl);
    }
  }, 60_000);

  it("serves every catalog query in the shape the schemas expect", async () => {
    const [catalog, products, materials] = await Promise.all([
      getCatalog(run),
      getProducts(run),
      getMaterials(run),
    ]);

    expect(catalog.products.map((product) => product.slug)).toEqual(
      products.map((product) => product.slug)
    );
    expect(catalog.materials.map((material) => material.slug)).toEqual(
      materials.map((material) => material.slug)
    );

    const product = products.at(0);
    const material = materials.at(0);

    expect(product).toBeDefined();
    expect(material).toBeDefined();

    if (product === undefined || material === undefined) {
      return;
    }

    expect(await getProduct(product.slug, run)).not.toBeNull();
    expect(await getMaterial(material.slug, run)).not.toBeNull();
  });
});
