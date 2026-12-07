import { expect, test, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import { adminApi, login, switchChannel, waitForMutation } from "./helpers";

/**
 * Browser-level e2e for the ready-made products' storefront card (ADR 0023
 * decision 5, the M11 card): the product page lists every storefront's row —
 * HU with its born-in prices, EUR until the owner adds it — the add dialog
 * demands a price per missing variant in the storefront's currency before the
 * save enables, and the price-edit dialog changes an existing storefront
 * price. Both saves are one server call landing the typed price the shop API
 * sells at. The server-side seam (transaction, refusals, the later-created
 * variant, the default-channel path) is the integration suite's
 * ready-made-storefront.test.ts; this proves the dashboard wiring.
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

test("the add-to-storefront dialog adds the product at the typed EUR prices", async ({ page }) => {
  await test.step("login and create the ready-made fixture", async () => {
    await login(page, "/products");
  });

  const productId = await createReadyMade(page, "e2e-kesztermek", "E2E Késztermék");

  await test.step("the product page shows the HU row born in and the EUR row not yet a member", async () => {
    await page.goto(`/dashboard/products/${productId}`);
    await expect(storefrontRow(page, "HU-áruház")).toContainText("E2E Késztermék 1");
    await expect(storefrontRow(page, "HU-áruház")).toContainText(/15\s000\sFt/);
    await expect(storefrontRow(page, "EUR-áruház")).toContainText("nem szerepel az áruházban");
  });

  await test.step("the dialog demands a price for every variant", async () => {
    await page.getByRole("button", { name: "Hozzáadás…" }).click();

    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: "Hozzáadás", exact: true });

    await expect(save).toBeDisabled();

    const prices = dialog.getByLabel("Ár (€)");
    const saved = waitForMutation(page, "AddProductToStorefront");

    await prices.nth(0).fill("19,99");
    await prices.nth(0).blur();
    await prices.nth(1).fill("42");
    await prices.nth(1).blur();

    // The committed values re-render in the currency's digits (cents).
    await expect(prices.nth(0)).toHaveValue("19.99");
    await expect(prices.nth(1)).toHaveValue("42.00");
    await expect(save).toBeEnabled();

    await save.click();
    await saved;
  });

  await test.step("the row reports the typed prices and the shop API sells at them", async () => {
    await expect(page.getByText("Hozzáadva az áruházhoz.")).toBeVisible();
    await expect(storefrontRow(page, "EUR-áruház")).toContainText(/19,99\sEUR/);
    await expect(storefrontRow(page, "EUR-áruház")).toContainText(/42,00\sEUR/);

    const shopApi = await page.request.post("http://localhost:4000/shop-api", {
      data: {
        query: SHOP_PRODUCT,
        variables: { id: productId },
      },
      headers: { "vendure-token": EUR_CHANNEL_TOKEN },
    });
    const body: unknown = await shopApi.json();
    const data = z.object({ data: ShopProductSchema }).parse(body).data;

    if (data.product === null) {
      throw new Error("A terméknek el kell kelleni az EUR áruházban.");
    }

    expect(
      data.product.variants.map((variant) => ({ sku: variant.sku, price: variant.price }))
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
    const shopApi = await page.request.post("http://localhost:4000/shop-api", {
      data: {
        query: SHOP_PRODUCT,
        variables: { id: productId },
      },
      headers: { "vendure-token": "babasarok-hu" },
    });
    const body: unknown = await shopApi.json();
    const data = z.object({ data: ShopProductSchema }).parse(body).data;

    if (data.product === null) {
      throw new Error("A terméknek el kell kelleni a HU áruházban.");
    }

    expect(
      data.product.variants.map((variant) => ({
        sku: variant.sku,
        priceWithTax: variant.priceWithTax,
      }))
    ).toContainEqual({ sku: "e2e-kesztermek-a", priceWithTax: 18_500 });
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
  const variantId = product.variants.at(0)?.id;

  if (variantId === undefined) {
    throw new Error("A késztermék változat nélkül jött létre.");
  }

  const note = page.getByTestId("default-channel-price-note");
  const priceInput = page.getByLabel("Price", { exact: true });

  await test.step("the hu channel edits the price", async () => {
    await page.goto(`/dashboard/product-variants/${variantId}`);
    await expect(priceInput).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  await test.step("the default channel points to the storefront card instead", async () => {
    await switchChannel(page, "Default channel");
    await page.goto(`/dashboard/product-variants/${variantId}`);
    await expect(note).toContainText("„Áruházak” kártyán");
    await expect(priceInput).toHaveCount(0);
    await expect(page.getByText("Adókategória")).toBeVisible();
  });
});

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
