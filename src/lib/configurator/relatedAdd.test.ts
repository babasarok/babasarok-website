/**
 * The "Beállítom" decision on a set sibling card: after the page reset to a
 * fresh item, the click must not save the untouched default again — it takes
 * the product's latest basket line's materials. A touched item or an edited
 * line keeps the save-then-navigate behavior.
 */
import { describe, expect, it } from "vitest";
import { serializeLineSelections } from "@babasarok/pricing";
import { relatedAddPlan } from "@/lib/configurator/relatedAdd";
import type { OrderLine } from "@/lib/basket/schemas";

const SLUG = "e2e-szett-fej";
const OTHER_SLUG = "e2e-szett-lab";

const FRESH_KEY = '[" ",1]';
const TOUCHED_KEY = '[{"anyag":{"kind":"material"}},1]';

function line(id: string, slug: string, selections: string): OrderLine {
  return {
    id,
    quantity: 1,
    unitPriceWithTax: 0,
    linePriceWithTax: 0,
    discountedLinePriceWithTax: 0,
    discounts: [],
    customFields: { selections, lengthCm: null },
    invalidReason: null,
    productVariant: {
      id: "variant",
      name: "",
      options: [],
      product: {
        slug,
        name: "",
        featuredAsset: null,
        productDefinition: null,
        productionTimeDays: 0,
      },
    },
  };
}

function headLine(id: string, selections: string): OrderLine {
  return line(id, SLUG, selections);
}

function plan(
  inputs: Partial<Parameters<typeof relatedAddPlan>[0]>
): ReturnType<typeof relatedAddPlan> {
  return relatedAddPlan({
    slug: SLUG,
    currentKey: FRESH_KEY,
    freshKey: FRESH_KEY,
    editingLineId: null,
    currentMaterials: new URLSearchParams("anyag=current"),
    lines: [],
    ...inputs,
  });
}

const ALFA = serializeLineSelections({
  anyag: { kind: "material", materialId: "e2e-szett-alfa", colors: ["feher"] },
});

describe("relatedAddPlan", () => {
  it("takes the untouched product's latest basket line's materials and saves nothing", () => {
    const result = plan({ lines: [headLine("7", ALFA)] });

    expect(result.persist).toBe(false);
    expect(result.materials.get("anyag")).toBe("e2e-szett-alfa");
    expect(result.materials.get("anyag_colors")).toBe("feher");
  });

  it("saves the current item when the untouched product has no basket line", () => {
    const result = plan({});

    expect(result.persist).toBe(true);
    expect(result.materials.get("anyag")).toBe("current");
  });

  it("saves the current item's materials when the buyer touched the fresh item", () => {
    const result = plan({ currentKey: TOUCHED_KEY, lines: [headLine("7", ALFA)] });

    expect(result.persist).toBe(true);
    expect(result.materials.get("anyag")).toBe("current");
  });

  it("saves the current item when editing a basket line", () => {
    const result = plan({ editingLineId: "7", lines: [headLine("7", ALFA)] });

    expect(result.persist).toBe(true);
    expect(result.materials.get("anyag")).toBe("current");
  });

  it("saves the current item before the page ever reset (no fresh key yet)", () => {
    const result = plan({ freshKey: null, lines: [headLine("7", ALFA)] });

    expect(result.persist).toBe(true);
  });

  it("picks the product's latest line by id, not the array's last or lexicographic order", () => {
    const older = headLine("9", ALFA);
    const newest = headLine(
      "12",
      serializeLineSelections({
        anyag: { kind: "material", materialId: "e2e-szett-beta", colors: [] },
      })
    );
    const result = plan({ lines: [newest, older] });

    expect(result.persist).toBe(false);
    expect(result.materials.get("anyag")).toBe("e2e-szett-beta");
  });

  it("ignores lines of other products", () => {
    const result = plan({ lines: [line("7", OTHER_SLUG, ALFA)] });

    expect(result.persist).toBe(true);
  });

  it("saves the current item when the latest line's selections do not parse", () => {
    const result = plan({ lines: [headLine("7", "not-json")] });

    expect(result.persist).toBe(true);
  });
});
