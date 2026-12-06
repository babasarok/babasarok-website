import { describe, expect, it } from "vitest";
import { formatMoney } from "../../shared/currency";
import {
  ProductDefinitionSchema,
  StoredProductDefinitionSchema,
} from "../../shared/product-definition/index";
import { plannedVariant, storefrontSyncPlan, variantDrift } from "./single-variant";

const definition = ProductDefinitionSchema.parse({
  id: "parna",
  basePrice: 9000,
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
        { id: "40", label: { hu: "40x40" }, price: 0 },
        { id: "50", label: { hu: "50x50" }, price: 2000 },
      ],
    },
  ],
});

const planned = plannedVariant(definition, { hu: "Párna", en: "Pillow" });

describe("plannedVariant", () => {
  it("plans one variant: the definition id, the product's names and the base price", () => {
    expect(planned).toEqual({ sku: "parna", name: { hu: "Párna", en: "Pillow" }, price: 9000 });
  });
});

describe("variantDrift", () => {
  it("reports nothing for the planned variant, whatever the key order of its names", () => {
    expect(
      variantDrift(planned, [{ ...planned, name: { en: "Pillow", hu: "Párna" } }], "HUF")
    ).toEqual([]);
  });

  it("reports a missing variant and surplus variants", () => {
    expect(variantDrift(planned, [], "HUF")).toEqual([
      { kind: "presence", label: "A termék változata hiányzik", from: null, to: null },
    ]);
    expect(variantDrift(planned, [planned, planned], "HUF")).toEqual([
      { kind: "presence", label: "2 változat van egy helyett", from: null, to: null },
    ]);
  });

  it("reports a changed SKU, name and price with their from/to values", () => {
    expect(variantDrift(planned, [{ sku: "regi", name: { hu: "Régi" }, price: 1 }], "HUF")).toEqual(
      [
        {
          kind: "sku",
          label: "SKU eltér: regi → parna",
          from: "regi",
          to: "parna",
        },
        {
          kind: "rename",
          label: "Név eltér: Régi → Párna",
          from: "Régi",
          to: "hu: Párna / en: Pillow",
        },
        {
          kind: "price",
          label: "Ár eltér: 1 → 9000",
          from: formatMoney(1, "HUF", "hu-HU"),
          to: formatMoney(9000, "HUF", "hu-HU"),
        },
      ]
    );
  });

  it("formats changed prices in the selected variant currency", () => {
    const drift = variantDrift({ ...planned, price: 9000 }, [{ ...planned, price: 1999 }], "EUR");

    expect(drift.at(0)?.from).toBe("19,99 EUR");
    expect(drift.at(0)?.to).toBe("90,00 EUR");
  });
});

describe("storefrontSyncPlan", () => {
  it("writes the EUR price of a fully priced definition at its authored minor-unit base price", () => {
    const stored = StoredProductDefinitionSchema.parse({
      id: "parna",
      basePrice: { hu: 9000, eur: 650 },
      pricing: { kind: "unit" },
      fields: [],
      forbiddenMaterialCombinations: [],
    });

    expect(storefrontSyncPlan(stored, "eur", true)).toEqual({
      kind: "write-eur-price",
      channelCode: "eur",
      price: 650,
    });
  });

  it("skips an incomplete EUR storefront definition without removing or warning", () => {
    const stored = StoredProductDefinitionSchema.parse({
      id: "parna",
      basePrice: { hu: 9000 },
      pricing: { kind: "unit" },
      fields: [],
      forbiddenMaterialCombinations: [],
    });

    expect(storefrontSyncPlan(stored, "eur", true)).toEqual({ kind: "skip" });
  });

  it("skips a named storefront whose channel is not provisioned", () => {
    const stored = StoredProductDefinitionSchema.parse({
      id: "parna",
      basePrice: { hu: 9000, eur: 650 },
      pricing: { kind: "unit" },
      fields: [],
      forbiddenMaterialCombinations: [],
    });

    expect(storefrontSyncPlan(stored, "eur", false)).toEqual({ kind: "skip" });
  });

  it("keeps the existing HU base-price plan unchanged", () => {
    const stored = StoredProductDefinitionSchema.parse({
      id: "parna",
      basePrice: { hu: 9000, eur: 650 },
      pricing: { kind: "unit" },
      fields: [],
      forbiddenMaterialCombinations: [],
    });

    expect(storefrontSyncPlan(stored, "hu", true)).toEqual({
      kind: "write-hu-price",
      price: 9000,
    });
  });
});
