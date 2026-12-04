import { describe, expect, it } from "vitest";
import { lengthProduct, unitProduct } from "../pricing/line-price-fixtures";
import { canonicalJson } from "./canonical-json";
import { preserveEurPricesFromHuEdit, StoredProductDefinitionSchema } from "./stored";
import { ProductDefinitionSchema } from "./product";

describe("StoredProductDefinitionSchema", () => {
  it.each([
    ["unit pricing", unitProduct],
    ["length pricing", lengthProduct],
  ])("wraps legacy flat %s amounts as HU prices", (_name, flat) => {
    const stored = StoredProductDefinitionSchema.parse(flat);

    expect(stored.basePrice).toEqual({ hu: flat.basePrice });
    expect(stored.fields).toMatchObject(
      flat.fields.map((field) => {
        if (field.kind === "choice" || field.kind === "material") {
          return {
            kind: field.kind,
            options: field.options.map((option) => ({ price: { hu: option.price } })),
          };
        }

        if (field.kind === "embroidery") {
          if (field.pricing.kind === "flat") {
            return {
              kind: field.kind,
              pricing: { kind: "flat", price: { hu: field.pricing.price } },
            };
          }

          return {
            kind: field.kind,
            pricing: { kind: "per-word", pricePerWord: { hu: field.pricing.pricePerWord } },
          };
        }

        return { kind: field.kind, price: { hu: field.price } };
      })
    );
  });

  it("round-trips the per-storefront shape", () => {
    const stored = {
      id: "eur-product",
      basePrice: { hu: 1000, eur: 1299 },
      pricing: { kind: "unit" },
      fields: [],
      forbiddenMaterialCombinations: [],
    };

    expect(canonicalJson(StoredProductDefinitionSchema.parse(stored))).toBe(canonicalJson(stored));
  });

  it("keeps existing EUR amounts when the HU editor saves flat values", () => {
    const previous = StoredProductDefinitionSchema.parse({
      id: "eur-product",
      basePrice: { hu: 1000, eur: 1299 },
      pricing: { kind: "unit" },
      fields: [
        {
          id: "size",
          kind: "choice",
          label: { hu: "Méret" },
          presentation: "radio",
          visibility: { kind: "always" },
          options: [
            { id: "small", label: { hu: "Kicsi" }, price: { hu: 0, eur: 10 } },
            { id: "large", label: { hu: "Nagy" }, price: { hu: 500, eur: 20 } },
          ],
        },
      ],
      forbiddenMaterialCombinations: [],
    });
    const huEdit = ProductDefinitionSchema.parse({
      id: "eur-product",
      basePrice: 1100,
      pricing: { kind: "unit" },
      fields: [
        {
          id: "size",
          kind: "choice",
          label: { hu: "Méret" },
          presentation: "radio",
          visibility: { kind: "always" },
          options: [
            { id: "small", label: { hu: "Kicsi" }, price: 25 },
            { id: "medium", label: { hu: "Közepes" }, price: 300 },
          ],
        },
      ],
      forbiddenMaterialCombinations: [],
    });

    expect(preserveEurPricesFromHuEdit(previous, huEdit)).toMatchObject({
      basePrice: { hu: 1100, eur: 1299 },
      fields: [
        {
          kind: "choice",
          options: [
            { id: "small", price: { hu: 25, eur: 10 } },
            { id: "medium", price: { hu: 300 } },
          ],
        },
      ],
    });
  });

  it("rejects missing required HU prices and invalid EUR prices", () => {
    expect(
      StoredProductDefinitionSchema.safeParse({
        id: "missing-hu",
        basePrice: { eur: 100 },
        pricing: { kind: "unit" },
        fields: [],
        forbiddenMaterialCombinations: [],
      }).success
    ).toBe(false);

    expect(
      StoredProductDefinitionSchema.safeParse({
        id: "negative-eur",
        basePrice: { hu: 1000, eur: -1 },
        pricing: { kind: "unit" },
        fields: [],
        forbiddenMaterialCombinations: [],
      }).success
    ).toBe(false);
  });
});
