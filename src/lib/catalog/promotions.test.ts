import { describe, expect, it } from "vitest";
import {
  applyCatalogPromotions,
  productConditionalOffers,
  productSaleBadge,
  promotionsForVariant,
  storewidePromotions,
} from "./promotions";
import type { CatalogPromotion } from "./mappers";

function promo(overrides: Partial<CatalogPromotion> = {}): CatalogPromotion {
  return {
    id: "5",
    name: "Készletes akció",
    kind: "percentage",
    scope: "item",
    value: 20,
    variantIds: ["3212", "3216"],
    facetValueIds: [],
    conditions: [],
    ...overrides,
  };
}

const sale = promo();
const facetSale = promo({
  id: "9",
  name: "Téli akció",
  value: 10,
  variantIds: [],
  facetValueIds: ["11"],
});
const fixedSale = promo({
  id: "10",
  name: "Fix kedvezmény",
  kind: "fixed",
  value: 2000,
  variantIds: ["3212"],
});

describe("promotionsForVariant", () => {
  it("matches by variant id", () => {
    expect(promotionsForVariant("3212", [], [sale, facetSale])).toEqual([sale]);
    expect(promotionsForVariant("9999", [], [sale, facetSale])).toEqual([]);
  });

  it("matches by facet value id", () => {
    expect(promotionsForVariant("9999", ["11"], [sale, facetSale])).toEqual([facetSale]);
  });

  it("requires both scopes when a promotion specifies both variant and facet ids", () => {
    const combined = promo({
      id: "12",
      name: "Kombinált",
      value: 15,
      variantIds: ["3212"],
      facetValueIds: ["11"],
    });

    expect(promotionsForVariant("3212", [], [combined])).toEqual([]);
    expect(promotionsForVariant("9999", ["11"], [combined])).toEqual([]);
    expect(promotionsForVariant("3212", ["11"], [combined])).toEqual([combined]);
  });

  it("matches storewide order percentage discounts and excludes conditional promotions", () => {
    const storewide = promo({
      id: "14",
      name: "Mindenre -10%",
      scope: "order",
      value: 10,
      variantIds: [],
      facetValueIds: [],
    });
    const conditional = promo({
      id: "15",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 30_000,
          taxInclusive: true,
          minimum: null,
          variantIds: [],
          facetValueIds: [],
          amountX: null,
          variantIdsX: [],
          amountY: null,
          variantIdsY: [],
        },
      ],
    });

    expect(promotionsForVariant("9999", [], [storewide, conditional])).toEqual([storewide]);
  });
});

describe("applyCatalogPromotions", () => {
  it("computes the discounted price for percentage and fixed promotions", () => {
    expect(applyCatalogPromotions(10_000, [sale])).toEqual({
      originalPrice: 10_000,
      discountedPrice: 8000,
      discountAmount: 2000,
      percentOff: 20,
      labels: ["Készletes akció"],
    });

    expect(applyCatalogPromotions(10_000, [fixedSale])).toEqual({
      originalPrice: 10_000,
      discountedPrice: 8000,
      discountAmount: 2000,
      percentOff: 20,
      labels: ["Fix kedvezmény"],
    });
  });

  it("stacks multiple matching promotions and clamps at zero", () => {
    expect(applyCatalogPromotions(10_000, [sale, facetSale, fixedSale])).toEqual({
      originalPrice: 10_000,
      discountedPrice: 5000,
      discountAmount: 5000,
      percentOff: 50,
      labels: ["Készletes akció", "Téli akció", "Fix kedvezmény"],
    });

    const huge = promo({ value: 150 });
    expect(applyCatalogPromotions(5000, [huge])?.discountedPrice).toBe(0);
  });

  it("returns null when no promotion applies", () => {
    expect(applyCatalogPromotions(10_000, [])).toBeNull();
    expect(applyCatalogPromotions(0, [sale])).toBeNull();
  });
});

describe("productSaleBadge", () => {
  const readyMadeProduct = {
    variantIds: ["3212", "9999"],
    facetValueIds: ["11"],
    ordering: {
      kind: "ready-made" as const,
      currencyCode: "HUF",
      optionGroups: [],
      variants: [
        { id: "3212", priceWithTax: 10_000, saleableStock: 1, soldOut: false, optionIds: [] },
        { id: "9999", priceWithTax: 10_000, saleableStock: 1, soldOut: false, optionIds: [] },
      ],
    },
  };

  it("picks the highest discount across in-stock ready-made variants", () => {
    const badge = productSaleBadge(readyMadeProduct, [sale, facetSale]);

    expect(badge).toEqual({
      percentOff: 30,
      fixedAmount: 0,
      label: "Készletes akció + Téli akció",
      text: "−30%",
    });
  });

  it("follows the selected ready-made variant when specified", () => {
    const badge = productSaleBadge(readyMadeProduct, [sale], "HUF", "hu", "9999");
    expect(badge).toBeNull();

    const selected = productSaleBadge(readyMadeProduct, [sale], "HUF", "hu", "3212");
    expect(selected?.text).toBe("−20%");
  });

  it("formats fixed-amount badges using the storefront currency", () => {
    const badge = productSaleBadge(readyMadeProduct, [fixedSale], "HUF", "hu", "3212");
    expect(badge).toMatchObject({
      percentOff: 0,
      fixedAmount: 2000,
      label: "Fix kedvezmény",
    });
    expect(badge?.text).toContain("2");
    expect(badge?.text).toContain("Ft");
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

describe("storewidePromotions and productConditionalOffers", () => {
  it("projects unconditional free shipping and storewide order discounts", () => {
    const notices = storewidePromotions([
      promo({
        id: "1",
        name: "Ingyenes szállítás",
        kind: "freeShipping",
        scope: "shipping",
        value: 0,
        variantIds: [],
      }),
      promo({
        id: "2",
        name: "3000 Ft mindenre",
        kind: "fixed",
        scope: "order",
        value: 3000,
        variantIds: [],
      }),
    ]);

    expect(notices).toEqual([
      { key: "1-freeShipping", promotionId: "1", name: "Ingyenes szállítás", kind: "freeShipping" },
      {
        key: "2-orderFixed",
        promotionId: "2",
        name: "3000 Ft mindenre",
        kind: "orderFixed",
        value: 3000,
      },
    ]);
  });

  it("projects multi-buy and Buy X Get Y offers for matching products", () => {
    const product = {
      variantIds: ["10"],
      facetValueIds: [],
      ordering: {
        kind: "ready-made" as const,
        currencyCode: "HUF",
        optionGroups: [],
        variants: [
          { id: "10", priceWithTax: 5000, saleableStock: 3, soldOut: false, optionIds: [] },
        ],
      },
    };
    const multiBuy = promo({
      id: "31",
      name: "Vegyél 2-t",
      value: 15,
      variantIds: ["10"],
      conditions: [
        {
          kind: "containsProducts",
          amount: null,
          taxInclusive: null,
          minimum: 2,
          variantIds: ["10"],
          facetValueIds: [],
          amountX: null,
          variantIdsX: [],
          amountY: null,
          variantIdsY: [],
        },
      ],
    });
    const bxgy = promo({
      id: "32",
      name: "2+1 ajándék",
      kind: "buyXGetY",
      value: 0,
      variantIds: ["11"],
      conditions: [
        {
          kind: "buyXGetY",
          amount: null,
          taxInclusive: null,
          minimum: null,
          variantIds: [],
          facetValueIds: [],
          amountX: 2,
          variantIdsX: ["10"],
          amountY: 1,
          variantIdsY: ["11"],
        },
      ],
    });

    expect(productConditionalOffers(product, [multiBuy, bxgy])).toEqual([
      {
        key: "31-percentage-item-multibuy",
        promotionId: "31",
        name: "Vegyél 2-t",
        kind: "multiBuy",
        minimum: 2,
        reward: { kind: "percentage", value: 15 },
      },
      {
        key: "32-buyXGetY-item-bxgy",
        promotionId: "32",
        name: "2+1 ajándék",
        kind: "buyXGetY",
        amountX: 2,
        amountY: 1,
        variantIdsX: ["10"],
        variantIdsY: ["11"],
      },
    ]);
  });
});
