import { expect, test, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import {
  adminApi,
  CREATE_DEFINITION,
  CreatedDefinition,
  currencyInputLabel,
  DEFINITION_STATE,
  DefinitionState,
  deleteDefinitionIfPresent,
  expandCard,
  fieldCardById,
  login,
} from "./helpers";

/**
 * Browser-level e2e for the editor's storefront toggle and the "EUR prices
 * missing" warnings (ADR 0022 M10, ADR 0023 decision 3). The editor's Árak
 * szerkesztése select chooses whose amounts every price input edits: the HU
 * forints (required, whole) or the EUR cents (optional — an absent price is an
 * empty input). The seam is the stored definition's per-storefront money
 * against the dashboard editor and the definitions list: what the owner types
 * in one storefront must not leak into the other, and a partly priced
 * definition must warn on the list and the product page until it is complete.
 *
 * The fixtures ride the admin API (helpers.ts); the partly priced one is
 * created directly in the stored shape, which the create mutation already
 * accepts. The EUR storefront channel is not provisioned in the e2e
 * environment, so the sync skips its (absent) channel and settles normally.
 */

interface StorefrontFixture {
  id: string;
  name: string;
  definition: unknown;
}

const NO_EUR_FIXTURE: StorefrontFixture = {
  id: "e2e-s1",
  name: "E2E S1",
  definition: {
    id: "e2e-s1",
    basePrice: 15_000,
    pricing: { kind: "unit" },
    fields: [
      {
        kind: "choice",
        id: "szin",
        label: { hu: "Szín" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kek", label: { hu: "Kék" }, price: 0 },
          { id: "piros", label: { hu: "Piros" }, price: 200 },
        ],
      },
    ],
    forbiddenMaterialCombinations: [],
  },
};

// Partly priced: the base price and one option carry EUR, the other does not.
const PARTLY_EUR_FIXTURE: StorefrontFixture = {
  id: "e2e-s2",
  name: "E2E S2",
  definition: {
    id: "e2e-s2",
    basePrice: { hu: 15_000, eur: 500 },
    pricing: { kind: "unit" },
    fields: [
      {
        kind: "choice",
        id: "szin",
        label: { hu: "Szín" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kek", label: { hu: "Kék" }, price: { hu: 0, eur: 100 } },
          { id: "piros", label: { hu: "Piros" }, price: { hu: 200 } },
        ],
      },
    ],
    forbiddenMaterialCombinations: [],
  },
};

const StoredPrices = z.object({
  basePrice: z.object({ hu: z.number(), eur: z.number().optional() }),
  fields: z.array(
    z.object({
      id: z.string(),
      options: z
        .array(
          z.object({
            id: z.string(),
            price: z.object({ hu: z.number(), eur: z.number().optional() }),
          })
        )
        .optional(),
    })
  ),
});

const DefinitionPrices = z.object({
  productDefinition: z.object({ definition: StoredPrices }).nullable(),
});

const DEFINITION_PRICES = `query ProductDefinitionPricesE2E($productId: String!) {
  productDefinition(productId: $productId) {
    definition
  }
}`;

async function createFixture(page: Page, fixture: StorefrontFixture): Promise<number> {
  await deleteDefinitionIfPresent(page, fixture.id);
  await adminApi(
    page,
    CREATE_DEFINITION,
    { definition: fixture.definition, name: fixture.name },
    CreatedDefinition
  );

  const state = await adminApi(page, DEFINITION_STATE, { productId: fixture.id }, DefinitionState);
  const nativeProductId = state.productDefinition?.nativeProductId;

  if (nativeProductId === null || nativeProductId === undefined) {
    throw new Error("A létrehozott definícióhoz nem tartozik natív termék.");
  }

  return nativeProductId;
}

async function storedPrices(page: Page, productId: string): Promise<z.output<typeof StoredPrices>> {
  const result = await adminApi(page, DEFINITION_PRICES, { productId }, DefinitionPrices);

  if (result.productDefinition === null) {
    throw new Error(`Nincs definíció: ${productId}`);
  }

  return result.productDefinition.definition;
}

function listRow(page: Page, label: string): Locator {
  return page.getByRole("row").filter({ hasText: label });
}

async function openFixtureEditor(page: Page, nativeProductId: number): Promise<void> {
  await page.goto(`/dashboard/products/${nativeProductId}`);
  await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
}

test("the storefront toggle edits EUR prices and leaves the HU ones untouched", async ({
  page,
}) => {
  await test.step("login and create the fixture", async () => {
    await login(page, "/products");
  });

  const nativeProductId = await createFixture(page, NO_EUR_FIXTURE);

  await test.step("open the fixture's configurator block", async () => {
    await openFixtureEditor(page, nativeProductId);
  });

  await test.step("a definition without EUR prices does not warn", async () => {
    await expect(page.getByTestId("eur-prices-missing")).toHaveCount(0);
  });

  await test.step("the HU storefront shows whole forints", async () => {
    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toHaveValue("15000");
  });

  await test.step("switching to EUR empties every price input", async () => {
    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Euró (€)" });

    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toHaveValue("");
    await expect(page.getByLabel("Alapár (€)")).toBeVisible();

    const szin = fieldCardById(page, "szin");
    await expandCard(szin);
    // The option rows carry HU prices, so the grid's details are already
    // revealed and the price inputs show without a Részletek click.
    await expect(szin.getByLabel(currencyInputLabel("Ár"))).toHaveCount(2);
    await expect(szin.getByLabel(currencyInputLabel("Ár")).nth(0)).toHaveValue("");
    await expect(szin.getByLabel(currencyInputLabel("Ár")).nth(1)).toHaveValue("");
  });

  await test.step("typing EUR amounts stores cents", async () => {
    const alapar = page.getByLabel(currencyInputLabel("Alapár"));
    await alapar.fill("12,34");
    await alapar.blur();
    await expect(alapar).toHaveValue("12.34");

    const szin = fieldCardById(page, "szin");
    const kekAr = szin.getByLabel(currencyInputLabel("Ár")).nth(0);
    await kekAr.fill("2,5");
    await kekAr.blur();
    await expect(kekAr).toHaveValue("2.50");
  });

  await test.step("saving a partly priced definition warns", async () => {
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();

    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("eur-prices-missing")).toBeVisible();
  });

  await test.step("the saved EUR amounts sit beside the untouched HU ones", async () => {
    const prices = await storedPrices(page, NO_EUR_FIXTURE.id);

    expect(prices.basePrice).toEqual({ hu: 15_000, eur: 1234 });
    expect(prices.fields[0].options).toEqual([
      { id: "kek", price: { hu: 0, eur: 250 } },
      { id: "piros", price: { hu: 200 } },
    ]);
  });

  await test.step("switching back to HU shows the unchanged forint prices", async () => {
    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Magyarország (Ft)" });

    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toHaveValue("15000");

    const szin = fieldCardById(page, "szin");
    await expect(szin.getByLabel(currencyInputLabel("Ár")).nth(0)).toHaveValue("0");
    await expect(szin.getByLabel(currencyInputLabel("Ár")).nth(1)).toHaveValue("200");
  });

  await test.step("the amounts survive a reload in both storefronts", async () => {
    await page.reload();
    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });

    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toHaveValue("15000");

    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Euró (€)" });
    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toHaveValue("12.34");

    const szin = fieldCardById(page, "szin");
    await expandCard(szin);
    await expect(szin.getByLabel(currencyInputLabel("Ár")).nth(0)).toHaveValue("2.50");
    await expect(szin.getByLabel(currencyInputLabel("Ár")).nth(1)).toHaveValue("");
  });
});

test("the EUR-prices-missing warning clears when the pricing completes", async ({ page }) => {
  await test.step("login and create the fixture", async () => {
    await login(page, "/products");
  });

  const nativeProductId = await createFixture(page, PARTLY_EUR_FIXTURE);

  await test.step("open the definitions list", async () => {
    await page.goto("/dashboard/product-definitions");
    await expect(page.getByText("Termékdefiníciók").first()).toBeVisible();
  });

  await test.step("the partly priced definition warns on the list", async () => {
    await expect(listRow(page, "E2E S2").getByTestId("eur-prices-missing")).toBeVisible();
  });

  await test.step("the product page warns too", async () => {
    await openFixtureEditor(page, nativeProductId);
    await expect(page.getByTestId("eur-prices-missing")).toBeVisible();
  });

  await test.step("entering the missing EUR amount completes the pricing", async () => {
    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Euró (€)" });

    const szin = fieldCardById(page, "szin");
    await expandCard(szin);
    // The option rows carry prices, so the grid's details are already
    // revealed.
    const pirosAr = szin.getByLabel(currencyInputLabel("Ár")).nth(1);
    await expect(pirosAr).toHaveValue("");
    await pirosAr.fill("3");
    await pirosAr.blur();

    await page.getByRole("button", { name: "Frissítés", exact: true }).click();

    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("eur-prices-missing")).toHaveCount(0);
  });

  await test.step("the list stops warning and confirms the complete pricing", async () => {
    await page.goto("/dashboard/product-definitions");

    await expect(listRow(page, "E2E S2").getByTestId("eur-prices-missing")).toHaveCount(0);
    await expect(listRow(page, "E2E S2").getByText("EUR árak készen")).toBeVisible();
  });
});
