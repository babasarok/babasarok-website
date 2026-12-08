import { expect, test, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import { STOREFRONTS } from "@babasarok/storefront";
import { adminApi, DEFAULT_CHANNEL_LABEL, login, switchChannel, waitForMutation } from "./helpers";

/**
 * Browser-level e2e for the ready-made products' storefront card (ADR 0023
 * decision 5, ADR 0025): a new product is in no storefront, the card lists a
 * row per storefront, the add dialog demands a price per missing variant in
 * the storefront's currency before the save enables — HU and EUR alike — the
 * price-edit dialog changes an existing storefront price, and removal goes
 * through a confirmation. Each save is one server call landing the typed
 * price the shop API sells at. The server-side seam (transaction, refusals,
 * the later-created variant, the default-channel path) is the integration
 * suite's ready-made-storefront.test.ts; this proves the dashboard wiring.
 */

const EUR_CHANNEL_TOKEN = "e2e-eur-storefront-token";

const CreatedProduct = z.object({ createProduct: z.object({ id: z.string() }) });
const CreatedVariants = z.object({
  createProductVariants: z.array(z.object({ id: z.string() })),
});

const CREATE_PRODUCT = `mutation CreateReadyMadeE2E($input: CreateProductInput!) {
  createProduct(input: $input) { id }
}`;

const CREATE_OPTION_GROUP = `mutation CreateOptionGroupE2E($input: CreateProductOptionGroupInput!) {
  createProductOptionGroup(input: $input) { id options { id } }
}`;

const ADD_OPTION_GROUP = `mutation AddOptionGroupE2E($productId: ID!, $optionGroupId: ID!) {
  addOptionGroupToProduct(productId: $productId, optionGroupId: $optionGroupId) { id }
}`;

const CREATE_PRODUCT_VARIANTS = `mutation CreateVariantsE2E($input: [CreateProductVariantInput!]!) {
  createProductVariants(input: $input) { id }
}`;

const SHOP_PRODUCT = `query ShopProductE2E($id: ID!) {
  product(id: $id) { variants { sku price priceWithTax } }
}`;

const ShopProductSchema = z.object({
  product: z
    .object({
      variants: z.array(z.object({ sku: z.string(), price: z.number(), priceWithTax: z.number() })),
    })
    .nullable(),
});

/** The row card of one storefront (the card lists HU and EUR). */
function storefrontRow(page: Page, label: string): Locator {
  return page.getByTestId("storefront-row").filter({ hasText: label });
}

test("the storefront card adds the product to HU and EUR at typed prices, edits and removes", async ({
  page,
}) => {
  await test.step("login and create the ready-made fixture", async () => {
    await login(page, "/products");
  });

  const productId = await createReadyMade(page, "e2e-kesztermek", "E2E Késztermék");

  await test.step("the product page shows both storefronts without the product", async () => {
    await page.goto(`/dashboard/products/${productId}`);
    await expect(storefrontRow(page, "HU-áruház")).toContainText("nem szerepel az áruházban");
    await expect(storefrontRow(page, "EUR-áruház")).toContainText("nem szerepel az áruházban");
  });

  await test.step("the HU dialog demands a forint price for every variant", async () => {
    await addThroughDialog(page, "HU-áruház", "Ár (HUF)", ["15000", "22500"], ["15000", "22500"]);
    await expect(storefrontRow(page, "HU-áruház")).toContainText(/15\s000\sFt/);
    await expect(storefrontRow(page, "HU-áruház")).toContainText(/22\s500\sFt/);
  });

  await test.step("the EUR dialog demands a euro price for every variant", async () => {
    await addThroughDialog(page, "EUR-áruház", "Ár (€)", ["19,99", "42"], ["19.99", "42.00"]);
    await expect(storefrontRow(page, "EUR-áruház")).toContainText(/19,99\sEUR/);
    await expect(storefrontRow(page, "EUR-áruház")).toContainText(/42,00\sEUR/);

    const product = await shopProduct(page, productId, EUR_CHANNEL_TOKEN);

    expect(
      product?.variants.map((variant) => ({ sku: variant.sku, price: variant.price }))
    ).toEqual([
      { sku: "e2e-kesztermek-a", price: 1999 },
      { sku: "e2e-kesztermek-b", price: 4200 },
    ]);
  });

  await test.step("the price-edit dialog changes the HU price", async () => {
    const huRow = storefrontRow(page, "HU-áruház");

    await huRow.getByRole("button", { name: "Árak módosítása…" }).click();

    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: "Mentés" });
    const prices = dialog.getByLabel("Ár (HUF)");

    // The assigned variants' current prices fill the inputs; the save stays
    // disabled while nothing changed.
    await expect(prices.nth(0)).toHaveValue("15000");
    await expect(prices.nth(1)).toHaveValue("22500");
    await expect(save).toBeDisabled();

    const saved = waitForMutation(page, "SetStorefrontPrices");

    await prices.nth(0).fill("18500");
    await prices.nth(0).blur();

    await expect(prices.nth(0)).toHaveValue("18500");
    await expect(save).toBeEnabled();

    await save.click();
    await saved;

    await expect(page.getByText("Árak mentve.")).toBeVisible();
    await expect(huRow).toContainText(/18\s500\sFt/);
    await expect(huRow).toContainText(/22\s500\sFt/);

    const product = await shopProduct(page, productId, STOREFRONTS.hu.channel.token);

    expect(
      product?.variants.map((variant) => ({
        sku: variant.sku,
        priceWithTax: variant.priceWithTax,
      }))
    ).toContainEqual({ sku: "e2e-kesztermek-a", priceWithTax: 18_500 });
  });

  await test.step("removing from EUR asks first and takes the product out of that shop", async () => {
    const eurRow = storefrontRow(page, "EUR-áruház");

    await eurRow.getByRole("button", { name: "Eltávolítás…" }).click();

    const dialog = page.getByRole("dialog");

    await expect(dialog).toContainText("árai is törlődnek");

    const removed = waitForMutation(page, "RemoveProductFromStorefront");

    await dialog.getByRole("button", { name: "Eltávolítás", exact: true }).click();
    await removed;

    await expect(page.getByText("Eltávolítva az áruházból.")).toBeVisible();
    await expect(eurRow).toContainText("nem szerepel az áruházban");
    expect(await shopProduct(page, productId, EUR_CHANNEL_TOKEN)).toBeNull();
    expect(await shopProduct(page, productId, STOREFRONTS.hu.channel.token)).not.toBeNull();
  });
});

test("the storefront card offers adding once the product page creates its first variant", async ({
  page,
}) => {
  await login(page, "/products");

  const huRow = storefrontRow(page, "HU-áruház");

  await test.step("a product created on the new-product page has nothing to add", async () => {
    await page.goto("/dashboard/products/new");
    await page.getByLabel("Product name", { exact: true }).fill("E2E Új késztermék");
    await expect(page.getByLabel("Slug", { exact: true })).toHaveValue("e2e-uj-kesztermek");
    await page.getByRole("button", { name: "Létrehozás", exact: true }).click();

    await page.waitForURL(/\/dashboard\/products\/\d+$/);
    await expect(huRow).toBeVisible();
    await expect(huRow.getByRole("button", { name: "Hozzáadás…" })).toHaveCount(0);
  });

  await test.step("the variant created on the page enables adding without a reload", async () => {
    const created = waitForMutation(page, "CreateProductVariants");

    await page.getByRole("button", { name: /Simple product/ }).click();
    await page.getByTestId("variant-sku-input").fill("e2e-kesz-uj-a");
    await page.getByRole("button", { name: "Create variant" }).click();
    await created;

    await expect(huRow.getByRole("button", { name: "Hozzáadás…" })).toBeEnabled();
  });
});

test("the variant page shows no price with the default channel active", async ({ page }) => {
  await login(page, "/products");

  const productId = await createReadyMade(page, "e2e-kesz-arnelkul", "E2E Ár nélkül");
  const { product } = await adminApi(
    page,
    `query VariantsE2E($id: ID!) { product(id: $id) { variants { id } } }`,
    { id: productId },
    z.object({ product: z.object({ variants: z.array(z.object({ id: z.string() })).min(1) }) })
  );

  await adminApi(
    page,
    ADD_TO_STOREFRONT,
    {
      input: {
        productId,
        storefrontCode: "hu",
        prices: product.variants.map((variant) => ({ variantId: variant.id, price: 15_000 })),
      },
    },
    z.unknown()
  );

  const variantId = product.variants.at(0)?.id;

  if (variantId === undefined) {
    throw new Error("A késztermék változat nélkül jött létre.");
  }

  const note = page.getByTestId("default-channel-price-note");
  const priceInput = page.getByLabel("Price", { exact: true });

  await test.step("the hu channel edits the price", async () => {
    await switchChannel(page, STOREFRONTS.hu.channel.code);
    await page.goto(`/dashboard/product-variants/${variantId}`);
    await expect(priceInput).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  await test.step("the default channel points to the storefront card instead", async () => {
    await switchChannel(page, DEFAULT_CHANNEL_LABEL);
    await page.goto(`/dashboard/product-variants/${variantId}`);
    await expect(note).toContainText("„Áruházak” kártyán");
    await expect(priceInput).toHaveCount(0);
    await expect(page.getByText("Adókategória")).toBeVisible();
  });
});

const ADD_TO_STOREFRONT = `mutation AddToStorefrontE2E($input: AddProductToStorefrontInput!) {
  addProductToStorefront(input: $input) { productAssigned }
}`;

async function addThroughDialog(
  page: Page,
  storefrontLabel: string,
  priceLabel: string,
  typed: readonly string[],
  committed: readonly string[]
): Promise<void> {
  await storefrontRow(page, storefrontLabel).getByRole("button", { name: "Hozzáadás…" }).click();

  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Hozzáadás", exact: true });

  await expect(save).toBeDisabled();

  const prices = dialog.getByLabel(priceLabel);
  const saved = waitForMutation(page, "AddProductToStorefront");

  for (const [at, text] of typed.entries()) {
    await prices.nth(at).fill(text);
    await prices.nth(at).blur();
  }

  // The committed values re-render in the currency's digits.
  for (const [at, text] of committed.entries()) {
    await expect(prices.nth(at)).toHaveValue(text);
  }

  await expect(save).toBeEnabled();
  await save.click();
  await saved;
  await expect(dialog).toHaveCount(0);
}

async function shopProduct(
  page: Page,
  productId: string,
  channelToken: string
): Promise<z.output<typeof ShopProductSchema>["product"]> {
  const response = await page.request.post("http://localhost:4000/shop-api", {
    data: { query: SHOP_PRODUCT, variables: { id: productId } },
    headers: { "vendure-token": channelToken },
  });
  const body: unknown = await response.json();

  return z.object({ data: ShopProductSchema }).parse(body).data.product;
}

async function createReadyMade(page: Page, slug: string, name: string): Promise<string> {
  const product = await adminApi(
    page,
    CREATE_PRODUCT,
    { input: { translations: [{ languageCode: "hu", name, slug, description: "" }] } },
    CreatedProduct
  );

  const group = await adminApi(
    page,
    CREATE_OPTION_GROUP,
    {
      input: {
        code: `${slug}-meret`,
        translations: [{ languageCode: "hu", name: "Méret" }],
        options: [
          { code: `${slug}-o1`, translations: [{ languageCode: "hu", name: "kicsi" }] },
          { code: `${slug}-o2`, translations: [{ languageCode: "hu", name: "nagy" }] },
        ],
      },
    },
    z.object({
      createProductOptionGroup: z.object({
        id: z.string(),
        options: z.array(z.object({ id: z.string() })).min(2),
      }),
    })
  );

  await adminApi(
    page,
    ADD_OPTION_GROUP,
    {
      productId: product.createProduct.id,
      optionGroupId: group.createProductOptionGroup.id,
    },
    z.unknown()
  );

  await adminApi(
    page,
    CREATE_PRODUCT_VARIANTS,
    {
      input: group.createProductOptionGroup.options.map((option, at) => ({
        productId: product.createProduct.id,
        translations: [{ languageCode: "hu", name: `${name} ${at + 1}` }],
        sku: `${slug}-${at === 0 ? "a" : "b"}`,
        price: at === 0 ? 15_000 : 22_500,
        stockOnHand: 10,
        optionIds: [option.id],
      })),
    },
    CreatedVariants
  );

  return product.createProduct.id;
}
