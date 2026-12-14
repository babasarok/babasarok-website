import { describe, expect, it } from "vitest";
import { applyCatalogPromotions, productSaleBadge, promotionsForVariant } from "./promotions";
import type { CatalogPromotion } from "./mappers";

const sale: CatalogPromotion = {
  id: "5",
  name: "Készletes akció",
  kind: "percentage",
  value: 20,
  variantIds: ["3212", "3216"],
  facetValueIds: [],
};

const facetSale: CatalogPromotion = {
  id: "9",
  name: "Téli akció",
  kind: "percentage",
  value: 10,
  variantIds: [],
  facetValueIds: ["11"],
};

describe("promotionsForVariant", () => {
  it("matches by variant id", () => {
    expect(promotionsForVariant("3212", [], [sale, facetSale])).toEqual([sale]);
    expect(promotionsForVariant("9999", [], [sale, facetSale])).toEqual([]);
  });

  it("matches by facet value id", () => {
    expect(promotionsForVariant("9999", ["11"], [sale, facetSale])).toEqual([facetSale]);
  });

  it("requires both scopes when a promotion specifies both variant and facet ids", () => {
    const combined: CatalogPromotion = {
      id: "12",
      name: "Kombinált",
      kind: "percentage",
      value: 15,
      variantIds: ["3212"],
      facetValueIds: ["11"],
    };

    expect(promotionsForVariant("3212", [], [combined])).toEqual([]);
    expect(promotionsForVariant("9999", ["11"], [combined])).toEqual([]);
    expect(promotionsForVariant("3212", ["11"], [combined])).toEqual([combined]);
  });
});

describe("applyCatalogPromotions", () => {
  it("computes the discounted price for a single percentage promotion", () => {
    expect(applyCatalogPromotions(10_000, [sale])).toEqual({
      originalPrice: 10_000,
      discountedPrice: 8000,
      discountAmount: 2000,
      percentOff: 20,
      labels: ["Készletes akció"],
    });
  });

  it("stacks multiple matching promotions and clamps at zero", () => {
    expect(applyCatalogPromotions(10_000, [sale, facetSale])).toEqual({
      originalPrice: 10_000,
      discountedPrice: 7000,
      discountAmount: 3000,
      percentOff: 30,
      labels: ["Készletes akció", "Téli akció"],
    });

    const huge: CatalogPromotion = { ...sale, value: 150 };
    expect(applyCatalogPromotions(5000, [huge])?.discountedPrice).toBe(0);
  });

  it("returns null when no promotion applies", () => {
    expect(applyCatalogPromotions(10_000, [])).toBeNull();
    expect(applyCatalogPromotions(0, [sale])).toBeNull();
  });
});

describe("productSaleBadge", () => {
  it("picks the highest discount across in-stock ready-made variants", () => {
    const badge = productSaleBadge(
      {
        variantIds: ["3212", "3216"],
        facetValueIds: ["11"],
        ordering: {
          kind: "ready-made",
          currencyCode: "HUF",
          optionGroups: [],
          variants: [
            { id: "3212", priceWithTax: 10_000, saleableStock: 1, soldOut: false, optionIds: [] },
            { id: "9999", priceWithTax: 10_000, saleableStock: 1, soldOut: false, optionIds: [] },
          ],
        },
      },
      [sale, facetSale]
    );

    expect(badge).toEqual({
      percentOff: 30,
      label: "Készletes akció",
      text: "−30%",
    });
  });

  it("ignores sold-out ready-made variants", () => {
    const badge = productSaleBadge(
      {
        variantIds: ["3212"],
        facetValueIds: [],
        ordering: {
          kind: "ready-made",
          currencyCode: "HUF",
          optionGroups: [],
          variants: [
            { id: "3212", priceWithTax: 10_000, saleableStock: 0, soldOut: true, optionIds: [] },
          ],
        },
      },
      [sale]
    );

    expect(badge).toBeNull();
  });
});
