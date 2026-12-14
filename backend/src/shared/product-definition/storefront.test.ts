import { describe, expect, it } from "vitest";
import { canonicalJson } from "./canonical-json";
import { StoredProductDefinitionSchema } from "./stored";
import type { ProductDefinition } from "./product";
import type { StoredProductDefinition } from "./stored";
import { lengthProduct, unitProduct } from "../pricing/line-price-fixtures";
import {
  countMissingStorefrontPrices,
  definitionForStorefront,
  hasMissingStorefrontPrices,
  missingStorefrontPriceItems,
  missingStorefrontPrices,
} from "./storefront";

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

function withoutChoiceOptionEur(
  definition: StoredProductDefinition,
  fieldId: string,
  optionId: string
): StoredProductDefinition {
  const fields: StoredProductDefinition["fields"] = definition.fields.map((field) => {
    if (field.kind !== "choice" || field.id !== fieldId) {
      return field;
    }

    return {
      ...field,
      options: field.options.map((option) => {
        if (option.id !== optionId) {
          return option;
        }

        const { eur: _eur, ...price } = option.price;

        return { ...option, price };
      }),
    };
  });

  return { ...definition, fields };
}

/** The length fixture with an input field as the pricing source — its price
 * is inert the same way a choice source's option prices are. */
const inputSourceProduct = StoredProductDefinitionSchema.parse({
  ...lengthProduct,
  pricing: { kind: "length", sourceFieldId: "hossz" },
  fields: [
    {
      kind: "input",
      id: "hossz",
      label: { hu: "Hosszúság" },
      visibility: { kind: "always" },
      required: true,
      price: 0,
    },
    ...lengthProduct.fields.filter((field) => field.id !== "sizes"),
  ],
});

function withoutFieldEurPrice(
  definition: StoredProductDefinition,
  fieldId: string
): StoredProductDefinition {
  const fields: StoredProductDefinition["fields"] = definition.fields.map((field) => {
    if ((field.kind !== "input" && field.kind !== "toggle") || field.id !== fieldId) {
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

  it("projects a EUR length definition whose source options carry no EUR price", () => {
    const stored = withoutChoiceOptionEur(
      withoutChoiceOptionEur(
        fullyPriceEur(StoredProductDefinitionSchema.parse(lengthProduct)),
        "sizes",
        "200"
      ),
      "sizes",
      "380"
    );
    const projected = definitionForStorefront(stored, "eur");

    if (projected === null) {
      throw new Error("A length definition is sellable without EUR prices on its source options.");
    }

    const sizes = projected.fields.find((field) => field.kind === "choice" && field.id === "sizes");

    if (sizes === undefined || sizes.kind !== "choice") {
      throw new Error("The length fixture has no sizes field.");
    }

    expect(sizes.options.map((option) => option.price)).toEqual([0, 0]);
  });

  it("projects a EUR length definition whose input source field carries no EUR price", () => {
    const stored = withoutFieldEurPrice(fullyPriceEur(inputSourceProduct), "hossz");
    const projected = definitionForStorefront(stored, "eur");

    if (projected === null) {
      throw new Error("A length definition is sellable without a EUR price on its source field.");
    }

    const hossz = projected.fields.find((field) => field.kind === "input");

    if (hossz === undefined) {
      throw new Error("The input-source fixture has no input field.");
    }

    expect(hossz.price).toBe(0);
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

  it("stays silent for a length definition whose only missing EUR prices are the source options", () => {
    const stored = withoutChoiceOptionEur(
      withoutChoiceOptionEur(
        fullyPriceEur(StoredProductDefinitionSchema.parse(lengthProduct)),
        "sizes",
        "200"
      ),
      "sizes",
      "380"
    );

    expect(hasMissingStorefrontPrices(stored, "eur")).toBe(false);
  });

  it("stays silent for a length definition whose only missing EUR price is its input source's", () => {
    const stored = withoutFieldEurPrice(fullyPriceEur(inputSourceProduct), "hossz");

    expect(hasMissingStorefrontPrices(stored, "eur")).toBe(false);
  });
});

describe("missingStorefrontPrices", () => {
  it("is null for a fully EUR-priced definition", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));

    expect(missingStorefrontPrices(complete, "eur")).toBeNull();
  });

  it("reports the base price alone", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const { eur: _eur, ...basePrice } = complete.basePrice;
    const stored = { ...complete, basePrice };

    expect(missingStorefrontPrices(stored, "eur")).toEqual({
      basePrice: true,
      fields: [],
    });
  });

  it("reports a field's own price as an entry without option ids", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const stored = withoutExtraEurPrice(complete);

    expect(missingStorefrontPrices(stored, "eur")).toEqual({
      basePrice: false,
      fields: [{ fieldId: "extra", optionIds: [] }],
    });
  });

  it("reports the missing material options by their material ids", () => {
    const stored = StoredProductDefinitionSchema.parse(lengthProduct);
    const material = stored.fields.find((field) => field.kind === "material");

    if (material === undefined) {
      throw new Error("The length fixture has no material field.");
    }

    const missing = missingStorefrontPrices(stored, "eur");
    const entry = missing?.fields.find((field) => field.fieldId === material.id);

    expect(entry).toEqual({
      fieldId: material.id,
      optionIds: material.options.map((option) => option.materialId),
    });
  });

  it("ignores the length source field's options", () => {
    const stored = withoutChoiceOptionEur(
      withoutChoiceOptionEur(
        fullyPriceEur(StoredProductDefinitionSchema.parse(lengthProduct)),
        "sizes",
        "200"
      ),
      "sizes",
      "380"
    );

    expect(missingStorefrontPrices(stored, "eur")).toBeNull();
  });

  it("ignores an input source field's own price", () => {
    const stored = withoutFieldEurPrice(fullyPriceEur(inputSourceProduct), "hossz");

    expect(missingStorefrontPrices(stored, "eur")).toBeNull();
  });
});

describe("countMissingStorefrontPrices", () => {
  it("counts the base price and every missing option and field-level amount", () => {
    const missing = missingStorefrontPrices(
      StoredProductDefinitionSchema.parse(unitProduct),
      "eur"
    );

    if (missing === null) {
      throw new Error("An unpriced definition must report its missing amounts.");
    }

    expect(countMissingStorefrontPrices(missing)).toBe(11);
  });

  it("counts a field-level miss once and the base price separately", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const stored = withoutExtraEurPrice(complete);
    const missing = missingStorefrontPrices({ ...stored, basePrice: { hu: 1000 } }, "eur");

    if (missing === null) {
      throw new Error("A partly priced definition must report its missing amounts.");
    }

    expect(missing.fields).toEqual([{ fieldId: "extra", optionIds: [] }]);
    expect(countMissingStorefrontPrices(missing)).toBe(2);
  });
});

describe("missingStorefrontPriceItems", () => {
  it("names the base price alone when only it is missing", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const { eur: _eur, ...basePrice } = complete.basePrice;
    const stored = { ...complete, basePrice };
    const missing = missingStorefrontPrices(stored, "eur");

    if (missing === null) {
      throw new Error("The definition must be missing its base price.");
    }

    expect(missingStorefrontPriceItems(stored, missing)).toEqual(["alapár"]);
  });

  it("names a field by its hu label when the field's own price is missing", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const stored = withoutExtraEurPrice(complete);
    const missing = missingStorefrontPrices(stored, "eur");

    if (missing === null) {
      throw new Error("The definition must be missing a field price.");
    }

    expect(missingStorefrontPriceItems(stored, missing)).toEqual(["Extra"]);
  });

  it("names a choice field with its missing option ids", () => {
    const complete = fullyPriceEur(StoredProductDefinitionSchema.parse(unitProduct));
    const stored = withoutChoiceOptionEur(complete, "szin", "piros");
    const missing = missingStorefrontPrices(stored, "eur");

    if (missing === null) {
      throw new Error("The definition must be missing an option price.");
    }

    expect(missingStorefrontPriceItems(stored, missing)).toEqual(["Szín (piros)"]);
  });

  it("names a material field's options by their material ids", () => {
    const stored = StoredProductDefinitionSchema.parse(lengthProduct);
    const material = stored.fields.find((field) => field.kind === "material");

    if (material === undefined) {
      throw new Error("The length fixture has no material field.");
    }

    const missing = missingStorefrontPrices(stored, "eur");

    if (missing === null) {
      throw new Error("The unpriced definition must miss amounts.");
    }

    const materialIds = material.options.map((option) => option.materialId);

    expect(missingStorefrontPriceItems(stored, missing)).toContain(
      `Anyag (${materialIds.join(", ")})`
    );
  });
});
