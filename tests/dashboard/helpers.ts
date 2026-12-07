import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import { STOREFRONTS } from "@babasarok/storefront";

/**
 * Shared helpers for the dashboard e2e specs. materials.spec.ts predates this
 * module and keeps its own copies of the login/mutation helpers.
 *
 * The API origin the dashboard bundle bakes in at build time: the e2e
 * webServer serves the admin API on :4000 (playwright.dashboard.config.ts).
 * Specs use it directly for setup the dashboard UI cannot perform (creating
 * fixtures without exercising a creation flow, hand-editing native data to
 * provoke drift).
 */
export const DASHBOARD = "/dashboard";
const ADMIN_API_URL = "http://localhost:4000/admin-api";
const SHOP_API_URL = "http://localhost:4000/shop-api";
// Fixed e2e superadmin, also set in backend/e2e.env (fresh database every
// run, so Vendure bootstraps exactly this administrator).
const EMAIL = "admin@babasarok.local";
const PASSWORD = "superadmin";

// The dashboard persists its bearer token here (localStorage of the :4100
// origin); sending it as a header authenticates the helper's requests
// regardless of cookie/CSRF details.
const SESSION_TOKEN_KEY = "vendure-session-token";

const sessionTokensReadAtLogin = new WeakMap<Page, string>();

const GqlEnvelope = z.object({
  data: z.unknown(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

export const CreatedDefinition = z.object({
  createProductDefinition: z.object({ productId: z.string(), syncState: z.string().optional() }),
});

export const DefinitionState = z.object({
  productDefinition: z.object({ nativeProductId: z.number().nullable() }).nullable(),
});

const NativeVariants = z.object({
  product: z
    .object({
      optionGroups: z.array(z.object({ code: z.string() })),
      variants: z.array(z.object({ id: z.string(), sku: z.string(), priceWithTax: z.number() })),
    })
    .nullable(),
});

const NATIVE_VARIANTS = `query NativeVariantsE2E($id: ID!) {
  product(id: $id) {
    optionGroups {
      code
    }
    variants {
      id
      sku
      priceWithTax
    }
  }
}`;

export const UpdatedVariant = z.object({
  updateProductVariant: z.object({ id: z.string() }),
});

const MaterialsList = z.object({
  materials: z.array(z.object({ id: z.string(), slug: z.string() })),
});

const CreatedMaterial = z.object({ createMaterial: z.object({ slug: z.string() }) });

const MATERIALS_QUERY = `query MaterialsE2E {
  materials {
    id
    slug
  }
}`;

const CREATE_MATERIAL = `mutation CreateMaterialE2E($input: MaterialInput!) {
  createMaterial(input: $input) {
    slug
  }
}`;

const DELETE_MATERIAL = `mutation DeleteMaterialE2E($id: ID!) {
  deleteMaterial(id: $id)
}`;

const DELETE_DEFINITION = `mutation DeleteProductDefinitionE2E($productId: String!) {
  deleteProductDefinition(productId: $productId)
}`;

const CREATE_PRODUCT = `mutation CreateProductE2E($input: CreateProductInput!) {
  createProduct(input: $input) {
    id
  }
}`;

const CREATE_PRODUCT_VARIANTS = `mutation CreateProductVariantsE2E($input: [CreateProductVariantInput!]!) {
  createProductVariants(input: $input) {
    id
  }
}`;

const CreatedProduct = z.object({
  createProduct: z.object({ id: z.string() }),
});

const CreatedVariants = z.object({
  createProductVariants: z.array(z.object({ id: z.string() })),
});

/** Creates a plain (non-generated) product with a single variant, for specs
 * that need the stock variants grid — generated products hide it in favor of
 * the configurator's own table. */
export async function createManualProduct(
  page: Page,
  slug: string,
  name = "E2E Manual Product"
): Promise<string> {
  const product = await adminApi(
    page,
    CREATE_PRODUCT,
    {
      input: {
        translations: [{ languageCode: "en", name, slug, description: "" }],
      },
    },
    CreatedProduct
  );

  const variants = await adminApi(
    page,
    CREATE_PRODUCT_VARIANTS,
    {
      input: [
        {
          productId: product.createProduct.id,
          sku: `${slug}--variant`,
          price: 15_400,
          translations: [{ languageCode: "en", name: "E2E Manual Variant" }],
        },
      ],
    },
    CreatedVariants
  );

  const variant = variants.createProductVariants.at(0);

  if (variants.createProductVariants.length !== 1 || variant === undefined) {
    throw new Error("A manuális terméket nem sikerült változattal ellátni.");
  }

  await adminApi(
    page,
    ADD_PRODUCT_TO_STOREFRONT,
    {
      input: {
        productId: product.createProduct.id,
        storefrontCode: "hu",
        prices: [{ variantId: variant.id, price: 15_400 }],
      },
    },
    z.unknown()
  );

  return product.createProduct.id;
}

const ADD_PRODUCT_TO_STOREFRONT = `mutation AddProductToStorefrontE2E($input: AddProductToStorefrontInput!) {
  addProductToStorefront(input: $input) {
    productAssigned
  }
}`;

const ADD_CONFIGURATOR_TO_STOREFRONT = `mutation AddConfiguratorToStorefrontE2E($input: ProductStorefrontInput!) {
  assignConfiguratorToStorefront(input: $input) {
    productAssigned
  }
}`;

/** Adds a configurator product to a storefront at its definition's prices,
 * as the owner does on the product page's storefront card. */
export async function addConfiguratorToStorefront(
  page: Page,
  nativeProductId: number,
  storefrontCode: "hu" | "eur"
): Promise<void> {
  await adminApi(
    page,
    ADD_CONFIGURATOR_TO_STOREFRONT,
    { input: { productId: String(nativeProductId), storefrontCode } },
    z.object({ assignConfiguratorToStorefront: z.object({ productAssigned: z.literal(true) }) })
  );
}

const CREATE_COLLECTION = `mutation CreateCollectionE2E($input: CreateCollectionInput!) {
  createCollection(input: $input) {
    id
  }
}`;

/** Creates a top-level collection without filters, in the HU storefront. */
export async function createCollection(page: Page, name: string, slug: string): Promise<void> {
  await adminApi(
    page,
    CREATE_COLLECTION,
    {
      input: {
        translations: [{ languageCode: "en", name, slug, description: "" }],
        filters: [],
      },
    },
    z.object({ createCollection: z.object({ id: z.string() }) }),
    STOREFRONTS.hu.channel.token
  );
}

/** The row cards of a narrow data table (the patched molecule's card layout,
 * ADR 0013). */
export function tableCards(page: Page): Locator {
  return page.locator('[data-slot="data-table-card"]');
}

/** Card titles in display order, reduced to the given fixture names. */
export async function cardOrder(page: Page, names: string[]): Promise<string[]> {
  const texts = await tableCards(page).allInnerTexts();

  return texts.flatMap((text) => names.filter((name) => text.includes(name)));
}

/** The drag handle beside the card that shows `name` (rows that cannot be
 * dragged have none, so handles do not line up with cards by index). */
export function cardDragHandle(page: Page, name: string): Locator {
  return page
    .getByRole("listitem")
    .filter({ has: tableCards(page).filter({ hasText: name }) })
    .getByRole("button", { name: "Drag to reorder" });
}

/** Drags `handle` with the pointer, in small steps (dnd-kit needs moves past
 * its activation threshold), until it sits just past `target`. */
export async function dragHandleOnto(page: Page, handle: Locator, target: Locator): Promise<void> {
  // The cards may sit below the phone viewport's fold; scroll the target in
  // first so both bounding boxes are viewport coordinates the pointer can
  // actually reach (the handle sits on the card right above the target).
  await target.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const to = await target.boundingBox();

  if (from === null || to === null) {
    throw new Error("A húzófogantyú nem látható.");
  }

  const x = from.x + from.width / 2;
  const startY = from.y + from.height / 2;
  const endY = to.y + to.height / 2 + 10;

  await page.mouse.move(x, startY);
  await page.mouse.down();

  for (let step = 1; step <= 10; step++) {
    await page.mouse.move(x, startY + ((endY - startY) * step) / 10);
  }

  await page.mouse.up();
}

/** Creates a definition fixture; the mutation returns before the queued sync
 * produced the native structure (that is what the sync spec asserts). The
 * `name` is the native Product's name (ADR 0011 decision 1). */
export const CREATE_DEFINITION = `mutation CreateProductDefinitionE2E($definition: JSON!, $name: String!) {
  createProductDefinition(definition: $definition, name: $name) {
    productId
    syncState
  }
}`;

export const DEFINITION_STATE = `query ProductDefinitionE2E($productId: String!) {
  productDefinition(productId: $productId) {
    nativeProductId
  }
}`;

/** The generated product's native option groups and live variants (ADR 0016: none and one). */
export async function nativeVariants(
  page: Page,
  nativeProductId: number,
  channelToken?: string
): Promise<{
  optionGroups: string[];
  variants: Array<{ id: string; sku: string; priceWithTax: number }>;
}> {
  const { product } = await adminApi(
    page,
    NATIVE_VARIANTS,
    { id: nativeProductId },
    NativeVariants,
    channelToken
  );

  if (product === null) {
    throw new Error(`Nincs natív termék: ${nativeProductId}`);
  }

  return {
    optionGroups: product.optionGroups.map((group) => group.code),
    variants: product.variants,
  };
}

/** The stock product page's own variants table (Money-formatted prices). */
export function stockTable(page: Page): Locator {
  return page
    .locator('[data-slot="data-table"]')
    .filter({ has: page.getByRole("columnheader", { name: "Price" }) });
}

/** A configurator field card, in definition order — the only binding for
 * freshly created rows, whose field ids are generated on save. */
export function fieldCard(page: Page, index: number): Locator {
  return page.locator('[data-testid="field-card"]').nth(index);
}

/** The configurator field card carrying a saved field id. */
export function fieldCardById(page: Page, fieldId: string): Locator {
  return page.locator(`[data-testid="field-card"][data-field-id="${fieldId}"]`);
}

export function currencyInputLabel(label: string): RegExp {
  // The label's text may continue with the VAT counterpart hint under the
  // input (the storefront price fields' Nettó/Bruttó line), so the match
  // anchors only the prefix.
  return new RegExp(String.raw`^${label} \(`);
}

/** Expands a collapsed field card via its header chevron; cards load
 * collapsed after every page load. */
export async function expandCard(card: Locator): Promise<void> {
  await card.getByRole("button", { name: "Mező kibontása" }).click();
}

interface FixtureMaterial {
  slug: string;
  label: string;
  colors?: Array<{ id: string; label: string; hex: string }>;
}

/** The materials the e2e server seeds (backend/scripts/e2e-server.ts), in the
 * shape the materials spec asserts; a failed attempt leaves them renamed,
 * mutated or deleted, so the spec's fixture setup re-creates them here. */
export const SEED_MATERIALS: FixtureMaterial[] = [
  { slug: "e2e-pamut", label: "Pamut", colors: [{ id: "feher", label: "Fehér", hex: "#f5f5f5" }] },
  { slug: "e2e-vaszon", label: "Vászon", colors: [] },
];

/** Ensures the fixture materials exist: the material specs mutate and delete
 * the seeded ones, so the product-definition specs rely on their own. */
export async function ensureMaterials(page: Page, materials: FixtureMaterial[]): Promise<void> {
  const existing = await adminApi(page, MATERIALS_QUERY, {}, MaterialsList);
  const known = new Set(existing.materials.map((material) => material.slug));

  for (const material of materials) {
    if (known.has(material.slug)) {
      continue;
    }

    await adminApi(
      page,
      CREATE_MATERIAL,
      {
        input: {
          slug: material.slug,
          translations: [{ languageCode: "hu", label: material.label }],
          colors: (material.colors ?? [{ id: "alap", label: "Alap", hex: "#f5f5f5" }]).map(
            (color) => ({
              id: color.id,
              translations: [{ languageCode: "hu", label: color.label }],
              hex: color.hex,
            })
          ),
        },
      },
      CreatedMaterial
    );
  }
}

/** Deletes a leftover fixture material from a previous attempt: createMaterial
 * hard-rejects an existing slug, so a retried spec must start without it. */
export async function deleteMaterialIfPresent(page: Page, slug: string): Promise<void> {
  const existing = await adminApi(page, MATERIALS_QUERY, {}, MaterialsList);
  const match = existing.materials.find((material) => material.slug === slug);

  if (match === undefined) {
    return;
  }

  await adminApi(
    page,
    DELETE_MATERIAL,
    { id: match.id },
    z.object({ deleteMaterial: z.boolean() })
  );
}

/** Deletes a leftover fixture definition from a previous attempt: the specs
 * re-create the same fixed productId and assert on its fresh-create state, so
 * each run must start from an absent id. */
export async function deleteDefinitionIfPresent(page: Page, productId: string): Promise<void> {
  const state = await adminApi(page, DEFINITION_STATE, { productId }, DefinitionState);

  if (state.productDefinition === null) {
    return;
  }

  await adminApi(
    page,
    DELETE_DEFINITION,
    { productId },
    z.object({ deleteProductDefinition: z.boolean() })
  );
}

/** Deep-links to a dashboard route and signs in on the redirect; the router
 * returns to the requested path after signing in. */
export async function login(page: Page, path: string): Promise<void> {
  await page.addInitScript(() => {
    if (localStorage.getItem("vendure-user-settings") === null) {
      localStorage.setItem("vendure-user-settings", JSON.stringify({ contentLanguage: "hu" }));
    }
  });
  await resetStoredActiveChannel(page);
  await page.goto(`${DASHBOARD}${path}`);
  await page.locator("#field-username").fill(EMAIL);
  await page.locator("#field-password").fill(PASSWORD);

  // The dashboard stores the active channel server-side and applies it once
  // read: a channel switch before that read would be overwritten by it.
  const settingsRead = page.waitForResponse(async (response) => {
    if (!(response.request().postData() ?? "").includes("GetSettingsStoreValue")) {
      return false;
    }

    return GqlEnvelope.parse(await response.json()).errors === undefined;
  });

  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(`**${DASHBOARD}${path}`);
  await settingsRead;

  const tokenHandle = await page.waitForFunction(
    (key) => localStorage.getItem(key),
    SESSION_TOKEN_KEY
  );
  const token = await tokenHandle.jsonValue();

  if (token === null) {
    throw new Error("A bejelentkezés után nincs munkamenet-token a localStorage-ban.");
  }

  sessionTokensReadAtLogin.set(page, token);
  await switchChannel(page, DEFAULT_CHANNEL_LABEL);
}

const USER_SETTINGS_KEY = "vendure.dashboard.userSettings";

const StoredUserSettings = z.object({
  activeChannel: z.object({ id: z.string() }),
  getSettingsStoreValue: z.record(z.string(), z.unknown()).nullable(),
});

/** The dashboard keeps the administrator's settings server-side and applies
 * them on every page load: a test that switched channels would leave the next
 * one there. Every login starts in the default channel, editing Hungarian. */
async function resetStoredActiveChannel(page: Page): Promise<void> {
  const signIn = await page.request.post(ADMIN_API_URL, {
    data: {
      query: `mutation SignInE2E($username: String!, $password: String!) {
        login(username: $username, password: $password) { __typename }
      }`,
      variables: { username: EMAIL, password: PASSWORD },
    },
  });
  const token = z
    .string({ message: "Az admin API bejelentkezés nem adott munkamenet-tokent." })
    .parse(signIn.headers()["vendure-auth-token"]);

  const headers = { Authorization: `Bearer ${token}` };
  const stored = StoredUserSettings.parse(
    await adminRequest(page, headers, {
      query: `query StoredUserSettingsE2E($key: String!) {
        activeChannel { id }
        getSettingsStoreValue(key: $key)
      }`,
      variables: { key: USER_SETTINGS_KEY },
    })
  );

  await adminRequest(page, headers, {
    query: `mutation ResetUserSettingsE2E($input: SettingsStoreInput!) {
      setSettingsStoreValue(input: $input) { result error }
    }`,
    variables: {
      input: {
        key: USER_SETTINGS_KEY,
        value: {
          ...stored.getSettingsStoreValue,
          contentLanguage: "hu",
          activeChannelId: stored.activeChannel.id,
        },
      },
    },
  });
  // The sign-in above shares the page's cookie jar; the dashboard signs in
  // through its own form.
  await page.context().clearCookies();
}

async function adminRequest(
  page: Page,
  headers: Record<string, string>,
  data: { query: string; variables: Record<string, unknown> }
): Promise<unknown> {
  const response = await page.request.post(ADMIN_API_URL, { data, headers });
  const envelope = GqlEnvelope.parse(await response.json());

  if (envelope.errors !== undefined && envelope.errors.length > 0) {
    throw new Error(envelope.errors.map((error) => error.message).join("\n"));
  }

  return envelope.data;
}

/** The channel switcher's label of the default channel, where the owner
 * creates and manages products (ADR 0025). */
export const DEFAULT_CHANNEL_LABEL = "Default channel";

/** Switches the dashboard's active channel through the sidebar's channel
 * switcher; the dashboard remembers the choice. */
export async function switchChannel(page: Page, label: string): Promise<void> {
  const sidebarToggle = page.locator("[data-sidebar=trigger]");
  const trigger = page.getByRole("button", { name: /Language:/ });
  const tokens = await channelTokensByLabel(page);
  const targetToken = tokens.get(label);

  if (targetToken === undefined) {
    throw new Error(`Nincs ilyen csatorna: ${label}`);
  }

  await expect(sidebarToggle).toBeVisible();

  const sidebarCollapsed = !(await trigger.isVisible());

  if (sidebarCollapsed) {
    await sidebarToggle.click();
  }

  // The label and the request token settle separately after a login: decide
  // only once they name the same channel.
  await expect
    .poll(async () => {
      const shown = (await trigger.textContent()) ?? "";
      const shownToken = [...tokens].find(([name]) => shown.startsWith(name))?.[1];

      return shownToken !== undefined && shownToken === (await selectedChannelToken(page));
    })
    .toBe(true);

  if ((await trigger.textContent())?.startsWith(label) !== true) {
    await trigger.click();
    await page
      .getByRole("menuitem")
      .filter({ hasText: new RegExp(`^${label}`) })
      .click();
    await expect(trigger).toContainText(label);
  }

  await expect.poll(() => selectedChannelToken(page)).toBe(targetToken);

  if (sidebarCollapsed) {
    await page.keyboard.press("Escape");
    await expect(trigger).toBeHidden();
  }
}

const DEFAULT_CHANNEL_CODE = "__default_channel__";

const ChannelTokens = z.object({
  channels: z.object({ items: z.array(z.object({ code: z.string(), token: z.string() })) }),
});

async function channelTokensByLabel(page: Page): Promise<Map<string, string>> {
  const { channels } = await adminApi(
    page,
    `query ChannelTokensE2E { channels { items { code token } } }`,
    {},
    ChannelTokens
  );

  return new Map(
    channels.items.map((channel) => {
      if (channel.code === DEFAULT_CHANNEL_CODE) {
        return [DEFAULT_CHANNEL_LABEL, channel.token];
      }

      return [channel.code, channel.token];
    })
  );
}

async function selectedChannelToken(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem("vendure-selected-channel-token"));
}

/** Resolves with the admin-api response that carries the named GraphQL
 * operation; start it before the triggering click and await it after. */
export async function waitForMutation(page: Page, name: string): Promise<void> {
  await page.waitForResponse(
    (response) =>
      response.url().includes("/admin-api") && (response.request().postData() ?? "").includes(name)
  );
}

/** Runs one shop-API operation on the given request context's session (the
 * order rides the context's cookie jar — pass an isolated context from
 * `request.newContext()` so the guest buyer's session stays separate from
 * the browser's logged-in admin session) and returns its `data` parsed
 * through `dataSchema`; GraphQL errors throw. */
export async function shopApi<S extends z.ZodType>(
  context: APIRequestContext,
  query: string,
  variables: Record<string, unknown>,
  dataSchema: S
): Promise<z.output<S>> {
  const response = await context.post(SHOP_API_URL, {
    data: { query, variables },
    headers: { "vendure-token": STOREFRONTS.hu.channel.token },
  });

  if (!response.ok()) {
    throw new Error(`shop-api responded ${response.status()}: ${await response.text()}`);
  }

  const body: unknown = await response.json();
  const envelope = GqlEnvelope.parse(body);

  if (envelope.errors !== undefined && envelope.errors.length > 0) {
    throw new Error(envelope.errors.map((error) => error.message).join("\n"));
  }

  return dataSchema.parse(envelope.data);
}

/** Runs one admin-API operation with the signed-in session's token and
 * returns its `data` parsed through `dataSchema`; GraphQL errors throw. */
export async function adminApi<S extends z.ZodType>(
  page: Page,
  query: string,
  variables: Record<string, unknown>,
  dataSchema: S,
  channelToken?: string
): Promise<z.output<S>> {
  const token = sessionTokensReadAtLogin.get(page);

  if (token === undefined) {
    throw new Error("Nincs bejelentkezési token — a login helper előbb fusson.");
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };

  if (channelToken !== undefined) {
    headers["vendure-token"] = channelToken;
  }

  const response = await page.request.post(ADMIN_API_URL, {
    data: { query, variables },
    headers,
  });

  if (!response.ok()) {
    throw new Error(`admin-api responded ${response.status()}: ${await response.text()}`);
  }

  const body: unknown = await response.json();
  const envelope = GqlEnvelope.parse(body);

  if (envelope.errors !== undefined && envelope.errors.length > 0) {
    throw new Error(envelope.errors.map((error) => error.message).join("\n"));
  }

  return dataSchema.parse(envelope.data);
}
