import { expect, test, type Page } from "@playwright/test";
import {
  adminApi,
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
 * decision 9, revised 2026-12-05): the product page's Áruházak card replaces
 * the sync-manages-it note with the real membership — assignment is the
 * owner's act, disabled while the definition's EUR pricing is incomplete (the
 * reason names the missing amounts), and removal is always available. The
 * server-side seam (refusals, the transaction, the sync's price-write-only
 * duty) is the integration suite's configurator-storefront.test.ts; this
 * proves the dashboard wiring.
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

test("the configurator storefront card gates assignment on complete EUR prices", async ({
  page,
}) => {
  await test.step("login and create the partly priced fixture", async () => {
    await login(page, "/products");
  });

  const incompleteProductId = await createFixture(page, PARTLY_EUR_FIXTURE);

  await test.step("the partly priced product's card disables the assignment", async () => {
    await openProductPage(page, incompleteProductId);

    const row = page.getByTestId("configurator-storefront-row");

    await expect(row).toContainText("EUR-áruház");
    await expect(row).toContainText("nem szerepel az áruházban");
    await expect(row.getByRole("button", { name: "Hozzáadás" })).toBeDisabled();
    await expect(page.getByTestId("configurator-storefront-missing")).toContainText("alapár");
    await expect(page.getByTestId("configurator-storefront-missing")).toContainText("Szín (piros)");
  });

  const completeProductId = await createFixture(page, COMPLETE_EUR_FIXTURE);

  await test.step("the fully priced product's card enables the assignment", async () => {
    await openProductPage(page, completeProductId);

    const row = page.getByTestId("configurator-storefront-row");

    await expect(row).toContainText("nem szerepel az áruházban");
    await expect(page.getByTestId("configurator-storefront-missing")).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Hozzáadás" })).toBeEnabled();
  });

  await test.step("assigning flips the card to the EUR price", async () => {
    const saved = waitForMutation(page, "AssignConfiguratorToStorefront");
    await page
      .getByTestId("configurator-storefront-row")
      .getByRole("button", { name: "Hozzáadás" })
      .click();
    await saved;

    await expect(page.getByText("Hozzáadva az áruházhoz.")).toBeVisible();
    await expect(page.getByTestId("configurator-storefront-row")).toContainText("5,00 EUR");
    await expect(page.getByTestId("configurator-storefront-row")).not.toContainText(
      "nem szerepel az áruházban"
    );
  });

  await test.step("removing returns the card to the unassigned state", async () => {
    const saved = waitForMutation(page, "RemoveConfiguratorFromStorefront");
    await page
      .getByTestId("configurator-storefront-row")
      .getByRole("button", { name: "Eltávolítás" })
      .click();
    await saved;

    await expect(page.getByText("Eltávolítva az áruházból.")).toBeVisible();

    const row = page.getByTestId("configurator-storefront-row");

    await expect(row).toContainText("nem szerepel az áruházban");
    await expect(row.getByRole("button", { name: "Hozzáadás" })).toBeEnabled();
  });
});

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
