import { describe, expect, it } from "vitest";
import { canonicalJson } from "./canonical-json";
import { StoredProductDefinitionSchema } from "./stored";
import type { ProductDefinition } from "./product";
import type { StoredProductDefinition } from "./stored";
import { lengthProduct, unitProduct } from "../pricing/line-price-fixtures";
import { definitionForStorefront, hasMissingStorefrontPrices } from "./storefront";

function fullyPriceEur(definition: StoredProductDefinition): StoredProductDefinition {
  const fields: StoredProductDefinition["fields"] = definition.fields.map((field) => {
    if (field.kind === "choice") {
      return {
        ...field,
        options: field.options.map((option) => ({
          ...option,
          price: { ...option.price, eur: 1234 },
        })),
      };
    }

    if (field.kind === "material") {
      return {
        ...field,
        options: field.options.map((option) => ({
          ...option,
          price: { ...option.price, eur: 1234 },
        })),
      };
    }

    if (field.kind === "input") {
      return { ...field, price: { ...field.price, eur: 1234 } };
    }

    if (field.kind === "toggle") {
      return { ...field, price: { ...field.price, eur: 1234 } };
    }

    if (field.pricing.kind === "flat") {
      return {
        ...field,
        pricing: { kind: "flat", price: { ...field.pricing.price, eur: 1234 } },
      };
    }

    return {
      ...field,
      pricing: {
        kind: "per-word",
        pricePerWord: { ...field.pricing.pricePerWord, eur: 1234 },
      },
    };
  });

  return {
    ...definition,
    basePrice: { ...definition.basePrice, eur: 1234 },
    fields,
  };
}

function withoutExtraEurPrice(definition: StoredProductDefinition): StoredProductDefinition {
  const fields: StoredProductDefinition["fields"] = definition.fields.map((field) => {
    if (field.kind !== "input" || field.id !== "extra") {
      return field;
    }

    const { eur: _eur, ...price } = field.price;

    return { ...field, price };
  });

  return { ...definition, fields };
}

function projectedPriceValues(definition: ProductDefinition): number[] {
  return [
    definition.basePrice,
    ...definition.fields.flatMap((field) => {
      if (field.kind === "choice" || field.kind === "material") {
        return field.options.map((option) => option.price);
      }

      if (field.kind === "input" || field.kind === "toggle") {
        return [field.price];
      }

      if (field.pricing.kind === "flat") {
        return [field.pricing.price];
      }

      return [field.pricing.pricePerWord];
    }),
  ];
}

describe("definitionForStorefront", () => {
  it.each([
    ["unit pricing", unitProduct],
    ["length pricing", lengthProduct],
  ])("projects the HU %s definition without changing it", (_name, stored) => {
    const storedDefinition = StoredProductDefinitionSchema.parse(stored);
    const projected = definitionForStorefront(storedDefinition, "hu");

    expect(projected).toEqual(stored);
    expect(canonicalJson(projected)).toBe(canonicalJson(stored));
  });

  it.each([
    ["unit pricing", unitProduct, 11],
    ["length pricing", lengthProduct, 8],
  ])(
    "projects every fully priced EUR %s amount into the flat shape",
    (_name, flat, amountCount) => {
      const stored = fullyPriceEur(StoredProductDefinitionSchema.parse(flat));
      const projected = definitionForStorefront(stored, "eur");

      if (projected === null) {
        throw new Error("A fully EUR-priced definition must project");
      }

      expect(projectedPriceValues(projected)).toEqual(
        Array.from({ length: amountCount }, () => 1234)
      );
    }
  );

  it("does not project a EUR definition when any amount is missing", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const stored = withoutExtraEurPrice(complete);

    expect(definitionForStorefront(stored, "eur")).toBeNull();
  });
});

describe("hasMissingStorefrontPrices", () => {
  it("warns when some but not every amount carries a EUR price", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const partly = withoutExtraEurPrice(complete);

    expect(hasMissingStorefrontPrices(partly, "eur")).toBe(true);
  });

  it("is silent for a fully EUR-priced definition", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));

    expect(hasMissingStorefrontPrices(complete, "eur")).toBe(false);
  });

  it("is silent when no amount carries a EUR price", () => {
    const unpriced = StoredProductDefinitionSchema.parse(unitProduct);

    expect(hasMissingStorefrontPrices(unpriced, "eur")).toBe(false);
  });
});
