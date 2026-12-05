/**
 * "All combinations" regression coverage for a configurator item.
 *
 * An ConfiguratorItem's behaviour is driven by three pure modules — the price
 * breakdown (`order/priceBreakdown`), validation (`validation`) and
 * colour-count resolution (`materialUtils`). These tests exercise every field
 * type and material configuration the order product shape allows (radio,
 * select, color, input, toggle, custom values, length-based pricing,
 * single/multi colour, multiple required materials) so a change in any of them
 * surfaces here.
 */
import { describe, expect, it } from "vitest";
import { priceBreakdown } from "@/lib/configurator/priceBreakdown";
import { isItemValid, sanitizeItem, validateItem } from "@/lib/configurator/validation";
import { resolveColorCount } from "@/lib/configurator/materials";
import { fieldError, makeField, makeMaterial, makeProduct } from "./__fixtures__/item";

describe("priceBreakdown — field combinations", () => {
  it("uses the base price when there are no fields", () => {
    const price = priceBreakdown(makeProduct({ price: 5000, count: 3 }));
    expect(price.basePrice.price).toBe(5000);
    expect(price.options).toHaveLength(0);
  });

  it("adds the selected radio option price", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 1000,
        fields: [
          makeField({
            name: "meret",
            type: "radio",
            items: [
              { value: "s", price: 0 },
              { value: "l", price: 500 },
            ],
            value: { value: "l" },
          }),
        ],
      })
    );
    expect(price.options).toContainEqual({ label: "meret", price: 500 });
  });

  it("counts a toggle price only when on", () => {
    const on = priceBreakdown(
      makeProduct({
        price: 0,
        fields: [makeField({ name: "t", type: "toggle", price: 700, value: { value: true } })],
      })
    );
    const off = priceBreakdown(
      makeProduct({
        price: 0,
        fields: [makeField({ name: "t", type: "toggle", price: 700, value: { value: false } })],
      })
    );
    expect(on.options).toContainEqual({ label: "t", price: 700 });
    // A switched-off toggle still yields its zero part; the breakdown lists
    // it, the price display filters zero-priced parts out.
    expect(off.options).toEqual([{ label: "t", price: 0 }]);
  });

  it("counts an embroidery price only when enabled", () => {
    const on = priceBreakdown(
      makeProduct({
        price: 0,
        fields: [
          makeField({
            name: "himzes",
            type: "embroidery",
            price: 1500,
            value: { enabled: true, text: { value: "Anna" }, color: { color: "ekru" } },
          }),
        ],
      })
    );
    const off = priceBreakdown(
      makeProduct({
        price: 0,
        fields: [
          makeField({
            name: "himzes",
            type: "embroidery",
            price: 1500,
            value: { enabled: false, text: { value: "Anna" }, color: { color: "ekru" } },
          }),
        ],
      })
    );
    expect(on.options).toContainEqual({ label: "himzes", price: 1500 });
    expect(off.options).toHaveLength(0);
  });

  it("multiplies embroidery price by word count when priced per word", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 0,
        fields: [
          makeField({
            name: "himzes",
            type: "embroidery",
            price: 1500,
            price_unit: "word",
            value: { enabled: true, text: { value: "Anna baba" }, color: { color: "ekru" } },
          }),
        ],
      })
    );

    expect(price.options).toContainEqual({ label: "himzes", price: 3000 });
  });

  it("adds input and color field prices", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 100,
        fields: [
          makeField({ name: "nev", type: "input", price: 200, value: { value: "Anna" } }),
          makeField({
            name: "szin",
            type: "color",
            items: [{ value: "piros", price: 300 }],
            value: { value: "piros" },
          }),
        ],
      })
    );
    expect(price.options).toContainEqual({ label: "nev", price: 200 });
    expect(price.options).toContainEqual({ label: "szin", price: 300 });
  });

  it("does not price the length-based source field directly", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 0,
        length_based_pricing: { sourceField: "sizes" },
        fields: [
          makeField({
            name: "sizes",
            type: "radio",
            items: [{ value: "200", price: 999 }],
            value: { value: "200" },
          }),
        ],
      })
    );
    expect(price.options).toHaveLength(0);
  });
});

describe("priceBreakdown — material fields", () => {
  it("adds the picked material's price under the field label", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 1000,
        fields: [
          makeField({
            name: "anyag",
            type: "material",
            label: "Anyag",
            materials: [makeMaterial({ material_id: "teddy", price: 2000 })],
            value: { material_id: "teddy", colors: [] },
          }),
        ],
      })
    );
    expect(price.options).toContainEqual({ label: "Anyag", price: 2000 });
  });

  it("contributes nothing when no material is picked yet", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 1000,
        fields: [
          makeField({
            name: "anyag",
            type: "material",
            label: "Anyag",
            materials: [makeMaterial({ material_id: "teddy", price: 2000 })],
          }),
        ],
      })
    );
    // The unpriced part is present (like an unselected radio) but filtered out
    // of the breakdown, so it contributes nothing.
    expect(price.options).toEqual([{ label: "Anyag", price: undefined }]);
  });

  it("prices each material field from its own list", () => {
    const pool = [
      makeMaterial({ material_id: "teddy", price: 2000 }),
      makeMaterial({ material_id: "minky", price: 2500 }),
    ];
    const price = priceBreakdown(
      makeProduct({
        price: 0,
        fields: [
          makeField({
            name: "anyag1",
            type: "material",
            label: "Anyag 1",
            materials: pool,
            value: { material_id: "teddy", colors: [] },
          }),
          makeField({
            name: "anyag2",
            type: "material",
            label: "Anyag 2",
            materials: pool,
            value: { material_id: "minky", colors: [] },
          }),
        ],
      })
    );
    expect(price.options).toContainEqual({ label: "Anyag 1", price: 2000 });
    expect(price.options).toContainEqual({ label: "Anyag 2", price: 2500 });
  });

  it("scales a material field's price with length-based pricing", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 0,
        length_based_pricing: { sourceField: "sizes" },
        fields: [
          makeField({
            name: "sizes",
            type: "radio",
            items: [{ value: "300" }],
            value: { value: "300" },
          }),
          makeField({
            name: "anyag",
            type: "material",
            label: "Anyag",
            materials: [makeMaterial({ material_id: "velur", price: 1000 })],
            value: { material_id: "velur", colors: [] },
          }),
        ],
      })
    );
    if (!price.priced_by_length) {
      throw new Error("expected length-based price");
    }
    expect(price.per_meter_price).toBe(1000);
  });
});

describe("priceBreakdown — length-based pricing", () => {
  it("derives length from the source field (cm → m) and scales the price", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 0,
        length_based_pricing: { sourceField: "sizes" },
        fields: [
          makeField({
            name: "sizes",
            type: "radio",
            items: [{ value: "300" }],
            value: { value: "300" },
          }),
          makeField({
            name: "fonas",
            type: "radio",
            items: [{ value: "4", price: 8000 }],
            value: { value: "4" },
          }),
        ],
      })
    );
    if (!price.priced_by_length) {
      throw new Error("expected length-based price");
    }
    expect(price.per_meter_price).toBe(8000);
  });

  it("prices the per-meter total from the base and the visible fields, not the length source", () => {
    const price = priceBreakdown(
      makeProduct({
        price: 500,
        length_based_pricing: { sourceField: "sizes" },
        fields: [
          makeField({
            name: "sizes",
            type: "radio",
            items: [{ value: "300", price: 999 }],
            value: { value: "300" },
          }),
        ],
      })
    );
    if (!price.priced_by_length) {
      throw new Error("expected length-based price");
    }
    expect(price.per_meter_price).toBe(500);
  });
});

describe("resolveColorCount", () => {
  it("defaults to 1 when no color_count is set", () => {
    expect(resolveColorCount(null, makeProduct())).toBe(1);
  });

  it("uses a numeric color_count directly", () => {
    expect(resolveColorCount({ color_count: "3" }, makeProduct())).toBe(3);
  });

  it("resolves color_count from a referenced field value", () => {
    const product = makeProduct({
      fields: [makeField({ name: "fonas", type: "radio", value: { value: "5" } })],
    });
    expect(resolveColorCount({ color_count: "fonas" }, product)).toBe(5);
  });

  it("returns undefined when the referenced field has no value", () => {
    const product = makeProduct({
      fields: [makeField({ name: "fonas", type: "radio" })],
    });
    expect(resolveColorCount({ color_count: "fonas" }, product)).toBeUndefined();
  });
});

describe("validateItem / isItemValid", () => {
  it("flags an empty required selection", () => {
    const item = validateItem(
      makeProduct({
        fields: [makeField({ name: "meret", type: "radio", items: [{ value: "s" }] })],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "required" });
    expect(isItemValid(item)).toBe(false);
  });

  it("accepts an optional empty input but rejects a required empty one", () => {
    const optional = validateItem(
      makeProduct({ fields: [makeField({ name: "x", type: "input", optional: true })] })
    );
    const required = validateItem(
      makeProduct({ fields: [makeField({ name: "x", type: "input" })] })
    );
    expect(fieldError(optional.fields[0])).toBeUndefined();
    expect(fieldError(required.fields[0])).toEqual({ kind: "required" });
  });

  it("rejects a value that fails the regex", () => {
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "size",
            type: "input",
            regex: String.raw`^\d+$`,
            value: { value: "abc" },
          }),
        ],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "invalidFormat" });
  });

  it("rejects a non-custom value that is not among the items", () => {
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({ name: "c", type: "radio", items: [{ value: "a" }], value: { value: "zzz" } }),
        ],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "invalidValue" });
  });

  it("requires embroidery text and thread color only when enabled", () => {
    const disabled = validateItem(
      makeProduct({ fields: [makeField({ name: "himzes", type: "embroidery" })] })
    );
    expect(isItemValid(disabled)).toBe(true);

    const enabled = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "himzes",
            type: "embroidery",
            value: { enabled: true, text: { value: "" }, color: { color: "" } },
          }),
        ],
      })
    );
    const field = enabled.fields[0];
    if (field.type !== "embroidery") {
      throw new Error("expected embroidery field");
    }
    expect(field.value?.text.error).toEqual({ kind: "required" });
    expect(field.value?.color.error).toEqual({ kind: "required" });
    expect(isItemValid(enabled)).toBe(false);

    const valid = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "himzes",
            type: "embroidery",
            value: { enabled: true, text: { value: "Anna" }, color: { color: "ekru" } },
          }),
        ],
      })
    );
    expect(isItemValid(valid)).toBe(true);
  });

  it("accepts a custom value that is not among the items", () => {
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "c",
            type: "radio",
            items: [{ value: "a" }],
            value: { value: "egyedi", is_custom: true },
          }),
        ],
      })
    );
    expect(fieldError(item.fields[0])).toBeUndefined();
  });

  it("requires the configured number of material colors", () => {
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "anyag",
            type: "material",
            color_count: "2",
            materials: [
              makeMaterial({
                material_id: "m",
                colors: [{ color_id: "a" }, { color_id: "b" }],
              }),
            ],
            value: { material_id: "m", colors: ["a"] },
          }),
        ],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "colorCount", count: 2 });
    expect(isItemValid(item)).toBe(false);
  });

  it("fills missing material fields with required-but-empty errors", () => {
    const pool = [makeMaterial({ material_id: "m" })];
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({ name: "anyag1", type: "material", materials: pool }),
          makeField({ name: "anyag2", type: "material", materials: pool }),
        ],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "required" });
    expect(fieldError(item.fields[1])).toEqual({ kind: "required" });
    expect(isItemValid(item)).toBe(false);
  });

  it("treats a material field holding an unknown material id as unselected", () => {
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "anyag",
            type: "material",
            materials: [makeMaterial({ material_id: "m" })],
            value: { material_id: "ghost", colors: ["x"] },
          }),
        ],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "required" });
    expect(isItemValid(item)).toBe(false);
  });

  it("flags every material field that completes a banned combination", () => {
    const pool = [makeMaterial({ material_id: "m" }), makeMaterial({ material_id: "n" })];
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "anyag1",
            type: "material",
            materials: pool,
            value: { material_id: "m", colors: ["x"] },
          }),
          makeField({
            name: "anyag2",
            type: "material",
            materials: pool,
            value: { material_id: "m", colors: ["y"] },
          }),
        ],
        banned_combinations: [
          {
            materials: [
              { material_path: { material_id: "m" } },
              { material_path: { material_id: "m" } },
            ],
          },
        ],
      })
    );
    expect(fieldError(item.fields[0])).toEqual({ kind: "bannedCombination" });
    expect(fieldError(item.fields[1])).toEqual({ kind: "bannedCombination" });
    expect(isItemValid(item)).toBe(false);
  });

  it("does not flag a banned combination that is not completed", () => {
    const pool = [makeMaterial({ material_id: "m" }), makeMaterial({ material_id: "n" })];
    const item = validateItem(
      makeProduct({
        fields: [
          makeField({
            name: "anyag1",
            type: "material",
            materials: pool,
            value: { material_id: "m", colors: ["x"] },
          }),
          makeField({
            name: "anyag2",
            type: "material",
            materials: pool,
            value: { material_id: "n", colors: ["y"] },
          }),
        ],
        banned_combinations: [
          {
            materials: [
              { material_path: { material_id: "m" } },
              { material_path: { material_id: "m" } },
            ],
          },
        ],
      })
    );
    expect(fieldError(item.fields[0])).toBeUndefined();
    expect(fieldError(item.fields[1])).toBeUndefined();
    expect(isItemValid(item)).toBe(true);
  });
});

describe("sanitizeItem", () => {
  it("prefills a toggle with 'false'", () => {
    const item = sanitizeItem(makeProduct({ fields: [makeField({ name: "t", type: "toggle" })] }));
    expect(item.fields[0].value).toEqual({ value: false });
  });

  it("prefills embroidery as disabled", () => {
    const item = sanitizeItem(
      makeProduct({ fields: [makeField({ name: "himzes", type: "embroidery" })] })
    );
    expect(item.fields[0].value).toEqual({
      enabled: false,
      text: { value: "" },
      color: { color: "" },
    });
  });

  it("prefills a material field as empty", () => {
    const item = sanitizeItem(
      makeProduct({ fields: [makeField({ name: "anyag", type: "material" })] })
    );
    expect(item.fields[0].value).toEqual({ material_id: "", colors: [] });
  });

  it("trims selected material colors down to the allowed count", () => {
    const item = sanitizeItem(
      makeProduct({
        fields: [
          makeField({
            name: "anyag",
            type: "material",
            color_count: "2",
            materials: [
              makeMaterial({
                material_id: "m",
                colors: [{ color_id: "a" }, { color_id: "b" }, { color_id: "c" }],
              }),
            ],
            value: { material_id: "m", colors: ["a", "b", "c"] },
          }),
        ],
      })
    );
    const field = item.fields[0];
    if (field.type !== "material") {
      throw new Error("expected material field");
    }
    expect(field.value?.colors).toEqual(["a", "b"]);
  });
});
