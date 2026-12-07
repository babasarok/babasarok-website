import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  adminApi,
  currencyInputLabel,
  expandCard,
  fieldCardById,
  CREATE_DEFINITION,
  CreatedDefinition,
  DEFINITION_STATE,
  DefinitionState,
  deleteDefinitionIfPresent,
  login,
  waitForMutation,
} from "./helpers";

/**
 * Browser-level e2e for the configurator products' storefront card (ADR 0022
 * decision 9, ADR 0025): a new product is in no storefront, the card lists a
 * row per storefront, adding is the owner's act — disabled while the
 * definition's EUR pricing is incomplete (the reason names the missing
 * amounts) — and removal goes through a confirmation. The server-side seam
 * (refusals, the transaction, the sync's price-write-only duty) is the
 * integration suite's configurator-storefront.test.ts; this proves the
 * dashboard wiring.
 */

interface StorefrontFixture {
  id: string;
  name: string;
  definition: unknown;
}

// The base price and one option carry EUR, the other does not: the assign
// button stays disabled and the reason names both missing amounts.
const PARTLY_EUR_FIXTURE: StorefrontFixture = {
  id: "e2e-m17a",
  name: "E2E M17 hiányos",
  definition: {
    id: "e2e-m17a",
    basePrice: { hu: 15_000 },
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

const COMPLETE_EUR_FIXTURE: StorefrontFixture = {
  id: "e2e-m17b",
  name: "E2E M17 kész",
  definition: {
    id: "e2e-m17b",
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
          { id: "piros", label: { hu: "Piros" }, price: { hu: 200, eur: 250 } },
        ],
      },
    ],
    forbiddenMaterialCombinations: [],
  },
};

test("the configurator storefront card adds to and removes from each storefront", async ({
  page,
}) => {
  await test.step("login and create the partly priced fixture", async () => {
    await login(page, "/products");
  });

  const incompleteProductId = await createFixture(page, PARTLY_EUR_FIXTURE);

  await test.step("the partly priced product can join HU but not EUR", async () => {
    await openProductPage(page, incompleteProductId);

    const hu = storefrontRow(page, "HU-áruház");
    const eur = storefrontRow(page, "EUR-áruház");

    await expect(hu).toContainText("nem szerepel az áruházban");
    await expect(hu.getByRole("button", { name: "Hozzáadás" })).toBeEnabled();
    await expect(eur).toContainText("nem szerepel az áruházban");
    await expect(eur.getByRole("button", { name: "Hozzáadás" })).toBeDisabled();
    await expect(eur.getByTestId("configurator-storefront-missing")).toContainText("alapár");
    await expect(eur.getByTestId("configurator-storefront-missing")).toContainText("Szín (piros)");
  });

  await test.step("completing the EUR prices in the editor enables the EUR add without a reload", async () => {
    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Euró (€)" });

    const piros = fieldCardById(page, "szin").getByLabel(currencyInputLabel("Ár")).nth(1);
    const alapar = page.getByLabel(currencyInputLabel("Alapár"));

    await expandCard(fieldCardById(page, "szin"));
    await alapar.fill("5");
    await alapar.blur();
    await piros.fill("2,5");
    await piros.blur();

    const saved = waitForMutation(page, "UpdateProductDefinition");

    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await saved;

    const eur = storefrontRow(page, "EUR-áruház");

    await expect(eur.getByRole("button", { name: "Hozzáadás" })).toBeEnabled();
    await expect(eur.getByTestId("configurator-storefront-missing")).toHaveCount(0);
  });

  const completeProductId = await createFixture(page, COMPLETE_EUR_FIXTURE);

  await test.step("the fully priced product starts in no storefront", async () => {
    await openProductPage(page, completeProductId);

    await expect(storefrontRow(page, "HU-áruház")).toContainText("nem szerepel az áruházban");
    await expect(storefrontRow(page, "EUR-áruház")).toContainText("nem szerepel az áruházban");
    await expect(page.getByTestId("configurator-storefront-missing")).toHaveCount(0);
  });

  for (const [label, price] of [
    ["HU-áruház", /15\s000\sFt/],
    ["EUR-áruház", /5,00\sEUR/],
  ] as const) {
    await test.step(`adding to the ${label} shows its price`, async () => {
      const row = storefrontRow(page, label);
      const saved = waitForMutation(page, "AssignConfiguratorToStorefront");

      await row.getByRole("button", { name: "Hozzáadás" }).click();
      await saved;

      await expect(page.getByText("Hozzáadva az áruházhoz.").first()).toBeVisible();
      await expect(row).toContainText(price);
      await expect(row).not.toContainText("nem szerepel az áruházban");
    });
  }

  for (const label of ["EUR-áruház", "HU-áruház"]) {
    await test.step(`removing from the ${label} asks first`, async () => {
      const row = storefrontRow(page, label);

      await row.getByRole("button", { name: "Eltávolítás…" }).click();

      const dialog = page.getByRole("dialog");

      await expect(dialog).toContainText("kikerül az áruházból");

      const removed = waitForMutation(page, "RemoveProductFromStorefront");

      await dialog.getByRole("button", { name: "Eltávolítás", exact: true }).click();
      await removed;

      await expect(dialog).toHaveCount(0);
      await expect(row).toContainText("nem szerepel az áruházban");
      await expect(row.getByRole("button", { name: "Hozzáadás" })).toBeEnabled();
    });
  }
});

function storefrontRow(page: Page, label: string): Locator {
  return page.getByTestId("configurator-storefront-row").filter({ hasText: label });
}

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

async function openProductPage(page: Page, nativeProductId: number): Promise<void> {
  await page.goto(`/dashboard/products/${nativeProductId}`);
  await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
}
