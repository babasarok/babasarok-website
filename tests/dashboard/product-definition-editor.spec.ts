import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  CREATE_DEFINITION,
  CreatedDefinition,
  currencyInputLabel,
  DASHBOARD,
  DEFINITION_STATE,
  DefinitionState,
  adminApi,
  deleteDefinitionIfPresent,
  ensureMaterials,
  expandCard,
  fieldCard,
  fieldCardById,
  login,
  nativeVariants,
  waitForMutation,
} from "./helpers";

/**
 * Browser-level e2e for the product-definition create and editor flows.
 * Creation happens on the stock /products/new page: the unified save bar's
 * "Konfigurátor" switch reveals the configurator blocks, and the unified
 * "Létrehozás" button runs the create (definition create + the stock form's
 * values patched onto the generated native product; the slug is the
 * definition id). After creating, the dashboard lands on the generated native
 * product's page, where the "Konfigurátor" page block is the editor home and
 * hosts delete. The editor edits the canonical definition in its input shape
 * and re-validates it with the canonical schema on save; the server
 * re-derives the native option groups/variants via the queued sync, whose
 * state the badge surfaces.
 *
 * Each field renders as a card (`data-testid="field-card"`) that starts
 * collapsed after every load: the header chevron opens the Alapadatok /
 * Beállítások / Speciális sections, and a per-card "Részletek" switch flips
 * the option grids between name-only and fully detailed rows (it turns on by
 * itself for load-bearing fields and fields whose rows carry data). In the
 * EUR view a partly EUR-priced definition marks every empty EUR input with a
 * warning border and a "hiányzik" hint, and the editor badge counts the
 * amounts the saved definition lacks. The
 * extension's Hungarian labels append a currency suffix from the default
 * channel and dashboard display locale; the stock product form around the
 * block renders untranslated English ("Product name", "Slug"), which is
 * what keeps the two forms' labels apart. The fixture materials are ensured
 * through the admin API (helpers.ts) because the material specs delete them.
 */

// One choice, one toggle, two material fields (the forbidden pair needs two
// material fields to be coverable), one input and one embroidery field.
const E2E_MATERIALS = [
  { slug: "e2e-m1", label: "Gyapjú" },
  { slug: "e2e-m2", label: "Len" },
];

function productIdFromUrl(url: string): number {
  return Number(/\/products\/(\d+)/.exec(url)?.[1]);
}

/** The material-picker select inside a material field card's option rows.
 * Role-based with an exact name: getByLabel substring-matches the field-type
 * select too, whose label text contains its "Anyag" option. */
function materialSelect(card: Locator, index: number): Locator {
  return card.getByRole("combobox", { name: "Anyag", exact: true }).nth(index);
}

// Prices in the stored shape: a number is the HU-only shorthand, the object
// form carries the optional EUR amount.
type FixturePrice = number | { hu: number; eur?: number };

interface FixtureDefinition {
  id: string;
  basePrice: FixturePrice;
  pricing: { kind: "unit" } | { kind: "length"; sourceFieldId: string };
  fields: Array<
    | {
        kind: "choice";
        id: string;
        label: { hu: string };
        presentation: "select" | "radio" | "color";
        visibility: { kind: "always" };
        options: Array<{ id: string; label: { hu: string }; price: FixturePrice }>;
      }
    | {
        kind: "material";
        id: string;
        label: { hu: string };
        colorCount: { kind: "fixed"; count: number };
        options: Array<{ materialId: string; price: FixturePrice }>;
      }
    | {
        kind: "input";
        id: string;
        label: { hu: string };
        visibility: { kind: "always" };
        required: boolean;
        price: FixturePrice;
      }
  >;
  forbiddenMaterialCombinations: Array<string[]>;
}

/** Creates a definition fixture through the admin API and opens the
 * generated native product's configurator block after the sync settles. */
async function openFixture(page: Page, definition: FixtureDefinition, name: string): Promise<void> {
  await deleteDefinitionIfPresent(page, definition.id);
  await adminApi(page, CREATE_DEFINITION, { definition, name }, CreatedDefinition);

  const state = await adminApi(
    page,
    DEFINITION_STATE,
    { productId: definition.id },
    DefinitionState
  );
  const nativeProductId = state.productDefinition?.nativeProductId;

  if (nativeProductId === null || nativeProductId === undefined) {
    throw new Error("A létrehozott definícióhoz nem tartozik natív termék.");
  }

  await page.goto(`/dashboard/products/${nativeProductId}`);
  await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
}

test("the configurator product lifecycle: create, edit every field kind, delete", async ({
  page,
}) => {
  await test.step("login, ensure materials and turn the Konfigurátor on", async () => {
    await login(page, "/products");
    await ensureMaterials(page, E2E_MATERIALS);
    await deleteDefinitionIfPresent(page, "e2e-f1");

    await page.goto(`${DASHBOARD}/products/new`);
    await page.getByRole("switch", { name: "Konfigurátoros termék" }).click();
    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toBeVisible();
  });

  await test.step("the literal 'new' slug is refused as the definition id", async () => {
    await page.getByLabel("Product name", { exact: true }).fill("E2E F1");
    // The stock slug input is readonly with auto-generation; the pencil
    // unlocks it for the manual "new" entry.
    await page.getByRole("button", { name: "Edit slug manually" }).click();
    await page.getByLabel("Slug", { exact: true }).fill("new");
    await page.getByRole("button", { name: "Létrehozás", exact: true }).click();

    await expect(page.getByText("Az azonosító nem lehet „new”.")).toBeVisible();
    await expect(page).toHaveURL(/products\/new$/);
  });

  await test.step("saving an empty field renders the zod errors readably", async () => {
    await page.getByLabel("Slug", { exact: true }).fill("e2e-f1");
    await page.getByRole("button", { name: "+ Választó mező" }).click();
    await page.getByRole("button", { name: "Létrehozás", exact: true }).click();

    await expect(page.getByText("fields.0.label.hu:")).toBeVisible();
    await expect(page.getByText("fields.0.options.0.label.hu:")).toBeVisible();
    await expect(
      page.getByText("Nem lehet üres, és nem kezdődhet vagy végződhet szóközzel").first()
    ).toBeVisible();
  });

  await test.step("fill fields of every kind and create the product", async () => {
    const alapar = page.getByLabel(currencyInputLabel("Alapár"));
    await alapar.fill("15000");
    await alapar.blur();

    // Codes are generated from the labels (no manual Kód inputs): "Szín" →
    // "szin", "Kék" → "kek", so the SKU assertions below hold unchanged.
    const valaszto = fieldCard(page, 0);
    await valaszto.getByLabel("Név").first().fill("Szín");
    await valaszto.getByLabel("Név").nth(1).fill("Kék");
    await valaszto.getByRole("button", { name: "+ Opció hozzáadása" }).click();
    await valaszto.getByLabel("Név").nth(2).fill("Piros");
    // The option grid starts name-only; the Részletek switch reveals the
    // price column so the Piros surcharge can be entered.
    await valaszto.getByRole("switch", { name: "Részletek" }).click();
    const pirosAr = valaszto.getByLabel(currencyInputLabel("Ár")).nth(1);
    await pirosAr.fill("500");
    await pirosAr.blur();

    await page.getByRole("button", { name: "+ Kapcsoló mező" }).click();
    const kapcsolo = fieldCard(page, 1);
    await kapcsolo.getByLabel("Név").first().fill("Ajándék csomagolás");
    const kapcsoloAr = kapcsolo.getByLabel(currencyInputLabel("Ár bekapcsolt állapotban"));
    await kapcsoloAr.fill("1000");
    await kapcsoloAr.blur();

    await page.getByRole("button", { name: "+ Anyag mező" }).click();
    const kulso = fieldCard(page, 2);
    await kulso.getByLabel("Név").first().fill("Külső anyag");
    await kulso.getByRole("button", { name: "+ Anyag hozzáadása" }).click();
    await materialSelect(kulso, 0).selectOption("e2e-m1");
    await kulso.getByRole("button", { name: "+ Anyag hozzáadása" }).click();
    await materialSelect(kulso, 1).selectOption("e2e-m2");
    await kulso.getByRole("switch", { name: "Részletek" }).click();
    const felar = kulso.getByLabel(currencyInputLabel("Felár")).nth(1);
    await felar.fill("250");
    await felar.blur();

    await page.getByRole("button", { name: "+ Anyag mező" }).click();
    const belso = fieldCard(page, 3);
    await belso.getByLabel("Név").first().fill("Belső anyag");
    await belso.getByRole("button", { name: "+ Anyag hozzáadása" }).click();
    await materialSelect(belso, 0).selectOption("e2e-m1");
    await belso.getByRole("button", { name: "+ Anyag hozzáadása" }).click();
    await materialSelect(belso, 1).selectOption("e2e-m2");

    await page.getByRole("button", { name: "+ Szabad szöveg mező" }).click();
    const felirat = fieldCard(page, 4);
    await felirat.getByLabel("Név").first().fill("Felirat");

    await page.getByRole("button", { name: "+ Hímzés mező" }).click();
    const himzes = fieldCard(page, 5);
    await himzes.getByLabel("Név").first().fill("Név hímzés");
    const szoAr = himzes.getByLabel(currencyInputLabel("Ár szavanként"));
    await szoAr.fill("300");
    await szoAr.blur();

    await page.getByRole("button", { name: "+ Kombináció hozzáadása" }).click();
    await page.getByLabel("1. anyag").selectOption("e2e-m1");
    await page.getByLabel("2. anyag").selectOption("e2e-m2");

    const create = waitForMutation(page, "mutation CreateProductDefinition");
    const patch = waitForMutation(page, "mutation PatchCreatedProduct");
    await page.getByRole("button", { name: "Létrehozás", exact: true }).click();
    await create;
    await patch;

    // The dashboard lands on the generated native product, whose configurator
    // block is now the editor home.
    await page.waitForURL(/\/dashboard\/products\/\d+$/);
  });

  await test.step("the sync settles on the product's one variant", async () => {
    // No pending assertion here: the one-variant sync settles in well under a
    // second, so the badge may already read synced by the time the block
    // loads. The pending transition is asserted after a save below, where
    // the mutation response pins it deterministically.
    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });

    const native = await nativeVariants(page, productIdFromUrl(page.url()));

    expect(native.optionGroups).toEqual([]);
    expect(native.variants).toEqual([
      expect.objectContaining({ sku: "e2e-f1", priceWithTax: 15_000 }),
    ]);
  });

  await test.step("editing option rows and adding a field persists on save", async () => {
    const szin = fieldCard(page, 0);
    await expandCard(szin);
    await szin.getByLabel("Név").nth(1).fill("Zafír");
    const pirosAr = szin.getByLabel(currencyInputLabel("Ár")).nth(1);
    await pirosAr.fill("700");
    await pirosAr.blur();

    const kapcsolo = fieldCard(page, 1);
    await expandCard(kapcsolo);
    const toggleAr = kapcsolo.getByLabel(currencyInputLabel("Ár bekapcsolt állapotban"));
    await toggleAr.fill("1200");
    await toggleAr.blur();

    const productUrl = page.url();
    await page.getByRole("link", { name: "Products", exact: true }).first().click();
    const leaveDialog = page.getByRole("dialog", { name: "Elhagyod az oldalt?" });
    await expect(leaveDialog).toBeVisible();
    await leaveDialog.getByRole("button", { name: "Mégse" }).click();
    await expect(leaveDialog).toHaveCount(0);
    expect(page.url()).toBe(productUrl);

    await page.getByRole("button", { name: "+ Választó mező" }).click();
    const meret = fieldCard(page, 6);
    await meret.getByLabel("Név").first().fill("Méret");
    await meret.getByLabel("Név").nth(1).fill("S");

    await page.getByLabel("Product name", { exact: true }).fill("E2E F1 átnevezve");

    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    // The save toast (4s) and the pending badge are transient — the sync can
    // settle before either is observed — so only the settled badge is asserted.
    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });

    await page.reload();

    await expect(page.getByLabel("Product name", { exact: true })).toHaveValue("E2E F1 átnevezve");

    const szinAfter = fieldCard(page, 0);
    await expandCard(szinAfter);
    await expect(szinAfter.getByLabel("Név").nth(1)).toHaveValue("Zafír");
    await expect(szinAfter.getByLabel(currencyInputLabel("Ár")).nth(1)).toHaveValue("700");
    const meretAfter = fieldCard(page, 6);
    await expandCard(meretAfter);
    await expect(meretAfter.getByLabel("Név").first()).toHaveValue("Méret");
    expect((await nativeVariants(page, productIdFromUrl(page.url()))).variants).toHaveLength(1);
  });

  await test.step("delete asks for confirmation and removes the native product", async () => {
    await page.getByRole("button", { name: "Törlés", exact: true }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("Termék törlése")).toBeVisible();
    await expect(dialog.getByText("Biztosan törlöd a terméket: e2e-f1?")).toBeVisible();

    const deletion = waitForMutation(page, "mutation DeleteProductDefinition");
    await dialog.getByRole("button", { name: "Continue" }).click();
    await deletion;

    await page.waitForURL("**/dashboard/products");
    await expect(page.getByRole("row", { name: /E2E F1/ })).toHaveCount(0);
  });
});

// A choice field whose rows carry no price, tooltip or custom value: its
// option grid starts name-only.
const CHOICE_FIXTURE: FixtureDefinition = {
  id: "e2e-b1",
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
        { id: "piros", label: { hu: "Piros" }, price: 0 },
      ],
    },
  ],
  forbiddenMaterialCombinations: [],
};

test("the pricing mode and source field persist through save round-trips", async ({ page }) => {
  const fixture: FixtureDefinition = {
    ...CHOICE_FIXTURE,
    id: "e2e-p1",
    fields: [
      ...CHOICE_FIXTURE.fields,
      {
        kind: "input",
        id: "hossz",
        label: { hu: "Hossz" },
        visibility: { kind: "always" },
        required: true,
        price: 0,
      },
    ],
  };

  await test.step("login and open the fixture's configurator block", async () => {
    await login(page, "/products");
    await openFixture(page, fixture, "E2E P1");
  });

  await test.step("switching to Méteráras reveals the source select and the hint", async () => {
    await page.getByLabel("Árazási mód").selectOption({ label: "Méteráras" });

    // With no source chosen yet the editor falls back to the first
    // string-valued field; the select must still offer an explicit pick.
    await expect(page.getByLabel("Forrásmező")).toBeVisible();
    await page.getByLabel("Forrásmező").selectOption("hossz");
    await expect(page.getByText("a forrásmező saját árai figyelmen kívül maradnak")).toBeVisible();
    await expect(fieldCardById(page, "hossz").getByText("méteráras forrás")).toBeVisible();
  });

  await test.step("the pricing mode and source field survive save and reload", async () => {
    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    await expect(page.getByText("Mentés sikeres — a szinkronizálás fut.")).toBeVisible();
    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });

    await page.reload();

    await expect(page.getByLabel("Árazási mód")).toHaveValue("length");
    await expect(page.getByLabel("Forrásmező")).toHaveValue("hossz");
    await expect(fieldCardById(page, "hossz").getByText("méteráras forrás")).toBeVisible();
  });

  await test.step("switching back to Darabáras drops the source field for good", async () => {
    await page.getByLabel("Árazási mód").selectOption({ label: "Darabáras" });
    await expect(page.getByLabel("Forrásmező")).toHaveCount(0);
    await expect(fieldCardById(page, "hossz").getByText("méteráras forrás")).toHaveCount(0);

    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });

    await page.reload();

    await expect(page.getByLabel("Árazási mód")).toHaveValue("unit");
    await expect(page.getByLabel("Forrásmező")).toHaveCount(0);
  });
});

test("the Részletek switch reveals a choice grid's details and auto-reveals saved prices", async ({
  page,
}) => {
  await test.step("login and open the fixture's configurator block", async () => {
    await login(page, "/products");
    await openFixture(page, CHOICE_FIXTURE, "E2E B1");
  });

  await test.step("a fresh grid shows the names only", async () => {
    const szin = fieldCardById(page, "szin");
    await expandCard(szin);

    await expect(szin.getByLabel("Érték", { exact: true })).toHaveCount(0);
    await expect(szin.getByLabel(currencyInputLabel("Ár"))).toHaveCount(0);
    // The field's own Súgó (Alapadatok) exists; the per-row ones do not yet.
    await expect(szin.getByLabel("Súgó")).toHaveCount(1);
    await expect(szin.getByLabel("Név")).toHaveCount(3);
  });

  await test.step("flipping Részletek reveals the Érték, Ár and Súgó columns", async () => {
    const szin = fieldCardById(page, "szin");
    await szin.getByRole("switch", { name: "Részletek" }).click();

    await expect(szin.getByLabel("Érték", { exact: true })).toHaveCount(2);
    await expect(szin.getByLabel(currencyInputLabel("Ár"))).toHaveCount(2);
    await expect(szin.getByLabel("Súgó")).toHaveCount(3);
  });

  await test.step("a saved non-zero price keeps the grid detailed after a reload", async () => {
    const szin = fieldCardById(page, "szin");
    const pirosAr = szin.getByLabel(currencyInputLabel("Ár")).nth(1);
    await pirosAr.fill("500");
    await pirosAr.blur();

    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
    await page.reload();

    const reloaded = fieldCardById(page, "szin");
    await expandCard(reloaded);

    // No Részletek click on this page load: the saved price turned the
    // details on by itself, so the columns are already revealed.
    await expect(reloaded.getByLabel(currencyInputLabel("Ár"))).toHaveCount(2);
    await expect(reloaded.getByLabel("Érték", { exact: true })).toHaveCount(2);
  });
});

test("the custom-value switch persists its pattern and placeholder and clears on disable", async ({
  page,
}) => {
  const fixture = { ...CHOICE_FIXTURE, id: "e2e-c1" };

  await test.step("login and open the fixture's configurator block", async () => {
    await login(page, "/products");
    await openFixture(page, fixture, "E2E C1");
  });

  await test.step("Egyéni érték reveals the pattern and placeholder inputs", async () => {
    const szin = fieldCardById(page, "szin");
    await expandCard(szin);
    await szin.getByRole("switch", { name: "Egyéni érték" }).click();

    await szin.getByLabel("Minta (regex)").fill("^[A-Za-z]+$");
    await szin.getByLabel("Helyőrző szöveg").fill("Saját szín");
  });

  await test.step("the custom value survives save and reload", async () => {
    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
    await page.reload();

    // The collapsed card advertises the custom value as a summary chip.
    await expect(page.getByText("egyéni érték", { exact: true })).toBeVisible();

    const szin = fieldCardById(page, "szin");
    await expandCard(szin);
    await expect(szin.getByLabel("Minta (regex)")).toHaveValue("^[A-Za-z]+$");
    await expect(szin.getByLabel("Helyőrző szöveg")).toHaveValue("Saját szín");
  });

  await test.step("disabling removes the custom value including its inputs", async () => {
    const szin = fieldCardById(page, "szin");
    await szin.getByRole("switch", { name: "Egyéni érték" }).click();
    await expect(szin.getByLabel("Minta (regex)")).toHaveCount(0);

    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    await expect(page.getByText("Szinkronizálva")).toBeVisible({ timeout: 60_000 });
    await page.reload();

    await expect(page.getByText("egyéni érték", { exact: true })).toHaveCount(0);

    const reloaded = fieldCardById(page, "szin");
    await expandCard(reloaded);
    await expect(reloaded.getByLabel("Minta (regex)")).toHaveCount(0);
  });
});

test("the Mezők expand-all toggle opens and closes every field card", async ({ page }) => {
  const fixture: FixtureDefinition = {
    ...CHOICE_FIXTURE,
    id: "e2e-x1",
    fields: [
      ...CHOICE_FIXTURE.fields,
      {
        kind: "choice",
        id: "meret",
        label: { hu: "Méret" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kicsi", label: { hu: "Kicsi" }, price: 0 },
          { id: "nagy", label: { hu: "Nagy" }, price: 0 },
        ],
      },
    ],
  };

  await test.step("login and open the fixture's configurator block", async () => {
    await login(page, "/products");
    await openFixture(page, fixture, "E2E X1");
  });

  await test.step("every card starts collapsed", async () => {
    await expect(fieldCardById(page, "szin").getByText("Speciális")).toHaveCount(0);
    await expect(fieldCardById(page, "meret").getByText("Speciális")).toHaveCount(0);
  });

  await test.step("the block-level toggle expands and collapses all cards", async () => {
    await page.getByRole("button", { name: "Összes kibontása/összecsukása" }).click();

    const szin = fieldCardById(page, "szin");
    await expect(szin.getByText("Speciális")).toBeVisible();
    await expect(szin.getByRole("button", { name: "Mező összecsukása" })).toBeVisible();

    const meret = fieldCardById(page, "meret");
    await expect(meret.getByText("Speciális")).toBeVisible();
    await expect(meret.getByRole("button", { name: "Mező összecsukása" })).toBeVisible();

    await page.getByRole("button", { name: "Összes kibontása/összecsukása" }).click();

    await expect(szin.getByText("Speciális")).toHaveCount(0);
    await expect(meret.getByText("Speciális")).toHaveCount(0);
  });

  await test.step("with one card opened by hand the toggle expands the rest", async () => {
    const szin = fieldCardById(page, "szin");
    await expandCard(szin);

    await page.getByRole("button", { name: "Összes kibontása/összecsukása" }).click();

    await expect(fieldCardById(page, "meret").getByText("Speciális")).toBeVisible();
    await expect(szin.getByText("Speciális")).toBeVisible();
  });
});

// Partly EUR-priced: the base price and one option of each field carry EUR,
// one option of each does not — the editor must point at exactly those.
const PARTLY_EUR_FIXTURE: FixtureDefinition = {
  id: "e2e-e1",
  basePrice: { hu: 15_000, eur: 4000 },
  pricing: { kind: "unit" },
  fields: [
    {
      kind: "choice",
      id: "szin",
      label: { hu: "Szín" },
      presentation: "select",
      visibility: { kind: "always" },
      options: [
        { id: "kek", label: { hu: "Kék" }, price: { hu: 0, eur: 0 } },
        { id: "piros", label: { hu: "Piros" }, price: { hu: 500 } },
      ],
    },
    {
      kind: "material",
      id: "anyag",
      label: { hu: "Anyag" },
      colorCount: { kind: "fixed", count: 1 },
      options: [
        { materialId: "e2e-m1", price: { hu: 0 } },
        { materialId: "e2e-m2", price: { hu: 250, eur: 100 } },
      ],
    },
  ],
  forbiddenMaterialCombinations: [],
};

test("the EUR view marks the amounts a partly priced definition lacks", async ({ page }) => {
  await test.step("login and open the fixture's configurator block", async () => {
    await login(page, "/products");
    await ensureMaterials(page, E2E_MATERIALS);
    await openFixture(page, PARTLY_EUR_FIXTURE, "E2E E1");
  });

  await test.step("the saved-state badge counts the missing EUR amounts", async () => {
    await expect(page.getByTestId("eur-prices-missing")).toHaveText("Hiányoznak az EUR árak (2)");
  });

  await test.step("the EUR view marks the unpriced options' empty inputs", async () => {
    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Euró (€)" });

    const szin = fieldCardById(page, "szin");
    await expandCard(szin);

    // The saved EUR price keeps the grid detailed; the priced option's input
    // stays plain, the unpriced one carries the warning mark.
    const kekEur = szin.getByLabel(currencyInputLabel("Ár")).nth(0);
    const pirosEur = szin.getByLabel(currencyInputLabel("Ár")).nth(1);
    await expect(kekEur).not.toHaveClass(/border-warning/);
    await expect(pirosEur).toHaveClass(/border-warning/);
    await expect(szin.getByText("hiányzik")).toHaveCount(1);

    const anyag = fieldCardById(page, "anyag");
    await expandCard(anyag);

    const gyapjúFelar = anyag.getByLabel(currencyInputLabel("Felár")).nth(0);
    const lenFelar = anyag.getByLabel(currencyInputLabel("Felár")).nth(1);
    await expect(gyapjúFelar).toHaveClass(/border-warning/);
    await expect(gyapjúFelar).toHaveValue("");
    await expect(lenFelar).not.toHaveClass(/border-warning/);
    await expect(anyag.getByText("hiányzik")).toHaveCount(1);
  });

  await test.step("entering 0 clears the mark", async () => {
    const anyag = fieldCardById(page, "anyag");
    const gyapjúFelar = anyag.getByLabel(currencyInputLabel("Felár")).nth(0);

    await gyapjúFelar.fill("0");
    await expect(anyag.getByText("hiányzik")).toHaveCount(0);
    await expect(gyapjúFelar).not.toHaveClass(/border-warning/);

    await gyapjúFelar.blur();
    await expect(gyapjúFelar).toHaveValue("0.00");
  });

  await test.step("saving re-counts the badge from the saved state", async () => {
    const update = waitForMutation(page, "mutation UpdateProductDefinition");
    await page.getByRole("button", { name: "Frissítés", exact: true }).click();
    await update;

    await expect(page.getByTestId("eur-prices-missing")).toHaveText("Hiányoznak az EUR árak (1)");
  });
});

test("a definition without EUR prices starts unmarked until one is entered", async ({ page }) => {
  const fixture: FixtureDefinition = { ...CHOICE_FIXTURE, id: "e2e-e2" };

  await test.step("login and open the fixture's configurator block", async () => {
    await login(page, "/products");
    await openFixture(page, fixture, "E2E E2");
  });

  await test.step("the EUR view starts unmarked and without the badge", async () => {
    await expect(page.getByTestId("eur-prices-missing")).toHaveCount(0);

    await page.getByLabel("Árak szerkesztése").selectOption({ label: "Euró (€)" });

    const szin = fieldCardById(page, "szin");
    await expandCard(szin);
    await szin.getByRole("switch", { name: "Részletek" }).click();

    await expect(szin.getByLabel(currencyInputLabel("Ár"))).toHaveCount(2);
    await expect(szin.getByText("hiányzik")).toHaveCount(0);
  });

  await test.step("entering the first EUR amount marks the rest", async () => {
    const szin = fieldCardById(page, "szin");
    const kekEur = szin.getByLabel(currencyInputLabel("Ár")).nth(0);

    await kekEur.fill("2");
    await kekEur.blur();
    await expect(kekEur).toHaveValue("2.00");

    const pirosEur = szin.getByLabel(currencyInputLabel("Ár")).nth(1);
    await expect(pirosEur).toHaveClass(/border-warning/);
    await expect(szin.getByText("hiányzik")).toHaveCount(1);
    await expect(page.getByLabel(currencyInputLabel("Alapár"))).toHaveClass(/border-warning/);

    await expect(page.getByTestId("eur-prices-missing")).toHaveCount(0);
  });
});
