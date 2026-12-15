import { z } from "zod";
import type { BrowserContext } from "@playwright/test";
import {
  HU_SELECTION,
  STOREFRONT_OVERRIDE_COOKIE,
  StorefrontOverrideCookieSchema,
  type StorefrontCode,
} from "../../src/lib/storefront/policy";
import { createShopQuery } from "../../src/lib/vendure/transport";

const API = "http://localhost:4000";
const PRODUCT_ID = "e2e-checkout";
const EMAIL = "admin@babasarok.local";
const PASSWORD = "superadmin";

const Envelope = z.object({
  data: z.unknown(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

let adminToken: string | null = null;

const shopQuery = createShopQuery({
  fetch,
  apiUrl: API,
  languageCode: "hu",
  getStorefront: () => Promise.resolve(HU_SELECTION),
});

export async function setHuStorefrontOverride(
  context: BrowserContext,
  baseURL: string
): Promise<void> {
  await setStorefrontOverride(context, baseURL, "hu");
}

export async function setStorefrontOverride(
  context: BrowserContext,
  baseURL: string,
  storefront: StorefrontCode
): Promise<void> {
  const { hostname } = new URL(baseURL);

  await context.addCookies([
    {
      name: STOREFRONT_OVERRIDE_COOKIE,
      value: StorefrontOverrideCookieSchema.parse(storefront),
      domain: hostname,
      path: "/",
      sameSite: "Lax",
    },
  ]);
}

/** One admin-API call, in the default channel where products are created
 * (ADR 0025) unless a storefront channel's token is given. */
async function gql<Schema extends z.ZodType>(
  query: string,
  variables: Record<string, unknown>,
  schema: Schema,
  channelToken?: string
): Promise<z.output<Schema>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Apollo-Require-Preflight": "true",
  };

  if (channelToken !== undefined) {
    headers["vendure-token"] = channelToken;
  }

  if (adminToken !== null) {
    headers.Authorization = `Bearer ${adminToken}`;
  }

  const response = await fetch(`${API}/admin-api`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables }),
  });
  const issued = response.headers.get("vendure-auth-token");

  if (issued !== null) {
    adminToken = issued;
  }

  const envelope = Envelope.parse(await response.json());

  if (envelope.errors !== undefined) {
    throw new Error(envelope.errors.map((error) => error.message).join("; "));
  }

  return schema.parse(envelope.data);
}

function definition(withLargeSize: boolean): Record<string, unknown> {
  return {
    id: PRODUCT_ID,
    // Per-storefront amounts (ADR 0023): the HU forints every existing test
    // asserts, plus the EUR cents the Europe storefront's journey sells at.
    basePrice: { hu: 9000, eur: 2000 },
    pricing: { kind: "unit" },
    forbiddenMaterialCombinations: [],
    fields: [
      {
        kind: "choice",
        id: "meret",
        label: { hu: "Méret" },
        presentation: "radio",
        visibility: { kind: "always" },
        options: [
          { id: "40", label: { hu: "40x40" }, price: { hu: 0, eur: 0 } },
          ...(withLargeSize
            ? [{ id: "50", label: { hu: "50x50" }, price: { hu: 2000, eur: 500 } }]
            : []),
        ],
      },
    ],
  };
}

async function login(): Promise<void> {
  await gql(
    `mutation Login($u: String!, $p: String!) { authenticate(input: { native: { username: $u, password: $p } }) { ... on CurrentUser { id } } }`,
    { u: EMAIL, p: PASSWORD },
    z.unknown()
  );
}

const ProductsSchema = z.object({
  products: z.object({
    items: z.array(
      z.object({
        slug: z.string(),
        productDefinition: z.object({ id: z.string() }).nullable(),
        variants: z.array(z.object({ priceWithTax: z.number() })),
      })
    ),
  }),
});

async function findShopProduct(
  productId: string,
  accept: (priceWithTax: number) => boolean
): Promise<string> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const result = await shopQuery({
      query: `query { products(options: { take: 50 }) { items { slug productDefinition variants { priceWithTax } } } }`,
      schema: ProductsSchema,
    });
    const found = result.products.items.find(
      (item) =>
        item.productDefinition?.id === productId &&
        item.variants.some((variant) => accept(variant.priceWithTax))
    );

    if (found !== undefined) {
      return found.slug;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`A(z) ${productId} fixture termék nem szinkronizálódott.`);
}

/** Creates the definition and adds its product to the HU storefront, as the
 * owner does on the product page's storefront card (ADR 0025). */
async function createDefinition(
  productDefinition: Record<string, unknown>,
  name: string
): Promise<void> {
  await login();
  try {
    await gql(
      `mutation C($definition: JSON!, $name: String!) { createProductDefinition(definition: $definition, name: $name) { productId } }`,
      { definition: productDefinition, name },
      z.unknown()
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("Már létezik")) {
      throw error;
    }
  }

  await addToStorefront(z.object({ id: z.string() }).parse(productDefinition).id, "hu");
}

async function addToStorefront(productId: string, storefrontCode: StorefrontCode): Promise<void> {
  const nativeId = await syncedNativeProductId(productId);

  try {
    await gql(
      `mutation A($input: ProductStorefrontInput!) { assignConfiguratorToStorefront(input: $input) { storefrontCode } }`,
      { input: { productId: String(nativeId), storefrontCode } },
      z.unknown()
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("áruházban van")) {
      throw error;
    }
  }
}

export async function createProduct(): Promise<string> {
  await createDefinition(definition(true), "E2E Párna");
  const slug = await findShopProduct(PRODUCT_ID, () => true);
  await addToStorefront(PRODUCT_ID, "eur");

  return slug;
}

function plainDefinition(id: string, basePrice: number): Record<string, unknown> {
  return {
    id,
    basePrice,
    pricing: { kind: "unit" },
    forbiddenMaterialCombinations: [],
    fields: [],
  };
}

const PRICED_PRODUCT_ID = "e2e-priced";
const PRICED_BEFORE = 5000;
const PRICED_AFTER = 6000;

export async function createPricedProduct(): Promise<void> {
  await createDefinition(plainDefinition(PRICED_PRODUCT_ID, PRICED_BEFORE), "E2E Változó ár");
  await findShopProduct(PRICED_PRODUCT_ID, () => true);
}

export async function raisePrice(): Promise<void> {
  await gql(
    `mutation U($productId: String!, $definition: JSON!) { updateProductDefinition(productId: $productId, definition: $definition) { productId } }`,
    {
      productId: PRICED_PRODUCT_ID,
      definition: plainDefinition(PRICED_PRODUCT_ID, PRICED_AFTER),
    },
    z.unknown()
  );
  await findShopProduct(PRICED_PRODUCT_ID, (price) => price === PRICED_AFTER);
}

const E2E_FREE_SHIPPING_PROMOTION_NAME = "E2E Ingyenes szállítás";

async function ensureFreeShippingPromotion(): Promise<void> {
  const { promotions } = await gql(
    `query { promotions { items { id name } } }`,
    {},
    z.object({
      promotions: z.object({ items: z.array(z.object({ id: z.string(), name: z.string() })) }),
    }),
    HU_SELECTION.token
  );

  if (promotions.items.some((item) => item.name === E2E_FREE_SHIPPING_PROMOTION_NAME)) {
    return;
  }

  await gql(
    `mutation($input: CreatePromotionInput!) { createPromotion(input: $input) { __typename } }`,
    {
      input: {
        enabled: true,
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
        translations: [
          { languageCode: "hu", name: E2E_FREE_SHIPPING_PROMOTION_NAME, description: "" },
        ],
      },
    },
    z.unknown(),
    HU_SELECTION.token
  );
}

export async function createDeliveryProduct(): Promise<void> {
  await createDefinition(plainDefinition("e2e-delivery", 30_000), "E2E Szállítás");
  await ensureFreeShippingPromotion();
  await findShopProduct("e2e-delivery", () => true);
}

const SET_MATERIALS = [
  { slug: "e2e-szett-alfa", label: "Alfa" },
  { slug: "e2e-szett-beta", label: "Béta" },
];

function setMemberDefinition(id: string, basePrice: number): Record<string, unknown> {
  return {
    id,
    basePrice,
    pricing: { kind: "unit" },
    forbiddenMaterialCombinations: [],
    fields: [
      {
        kind: "material",
        id: "anyag",
        label: { hu: "Anyag" },
        options: SET_MATERIALS.map((material) => ({ materialId: material.slug, price: 0 })),
        colorCount: { kind: "fixed", count: 1 },
      },
    ],
  };
}

const SyncedSchema = z.object({
  productDefinition: z.object({
    nativeProductId: z.number().nullable(),
    syncState: z.string(),
    syncError: z.string().nullable(),
  }),
});

/** The native product once the sync wrote its variant: a storefront takes the
 * product only with its variant. */
async function syncedNativeProductId(productId: string): Promise<number> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { productDefinition } = await gql(
      `query($productId: String!) { productDefinition(productId: $productId) { nativeProductId syncState syncError } }`,
      { productId },
      SyncedSchema
    );

    if (productDefinition.syncState === "failed") {
      throw new Error(
        `A(z) ${productId} szinkronizálása meghiúsult: ${productDefinition.syncError}`
      );
    }

    if (productDefinition.syncState === "synced" && productDefinition.nativeProductId !== null) {
      return productDefinition.nativeProductId;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`A(z) ${productId} nem szinkronizálódott.`);
}

export const SET_TITLE = "E2E Szett";
const SET_DISCOUNT = 1000;

export async function createSet(): Promise<void> {
  await login();

  for (const material of SET_MATERIALS) {
    // Idempotent: a retried run re-seeds into a database that already holds
    // the material, and "Már létezik anyag" must not fail the seed.
    await gql(
      `mutation($input: MaterialInput!) { createMaterial(input: $input) { slug } }`,
      {
        input: {
          slug: material.slug,
          translations: [{ languageCode: "hu", label: material.label }],
          colors: [
            { id: "feher", translations: [{ languageCode: "hu", label: "Fehér" }], hex: "#f5f5f5" },
          ],
        },
      },
      z.unknown()
    ).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes("Már létezik anyag")) {
        throw error;
      }
    });
  }

  await createDefinition(setMemberDefinition("e2e-szett-fej", 3000), "E2E Szett Fej");
  await createDefinition(setMemberDefinition("e2e-szett-lab", 4000), "E2E Szett Láb");

  const fej = await syncedNativeProductId("e2e-szett-fej");
  const lab = await syncedNativeProductId("e2e-szett-lab");

  // A set is one promotion: members on the condition, the flat Ft amount on
  // the action, the Hungarian name as the set label (ADR 0014). Idempotent:
  // Playwright re-runs this seed when a worker restarts, and a database that
  // already holds the set refuses a second promotion over the same members.
  await gql(
    `mutation($input: CreatePromotionInput!) { createPromotion(input: $input) { __typename } }`,
    {
      input: {
        enabled: true,
        conditions: [
          {
            code: "babasarok-product-set-members",
            arguments: [{ name: "productIds", value: JSON.stringify([fej, lab]) }],
          },
        ],
        actions: [
          {
            code: "babasarok-product-set-discount",
            arguments: [{ name: "amount", value: String(SET_DISCOUNT) }],
          },
        ],
        translations: [{ languageCode: "hu", name: SET_TITLE }],
      },
    },
    z.unknown(),
    HU_SELECTION.token
  ).catch((error: unknown) => {
    if (!(error instanceof Error) || !error.message.includes("szett-promóció már tartalmazza")) {
      throw error;
    }
  });
  await findShopProduct("e2e-szett-fej", () => true);
  await findShopProduct("e2e-szett-lab", () => true);
}

export async function withdrawLargeSize(): Promise<void> {
  await gql(
    `mutation U($productId: String!, $definition: JSON!) { updateProductDefinition(productId: $productId, definition: $definition) { productId } }`,
    { productId: PRODUCT_ID, definition: definition(false) },
    z.unknown()
  );
}

/** Re-enables the size the withdrawn-option test takes away (the spec files share one catalog). */
export async function restoreLargeSize(): Promise<void> {
  await gql(
    `mutation U($productId: String!, $definition: JSON!) { updateProductDefinition(productId: $productId, definition: $definition) { productId } }`,
    { productId: PRODUCT_ID, definition: definition(true) },
    z.unknown()
  );
}
