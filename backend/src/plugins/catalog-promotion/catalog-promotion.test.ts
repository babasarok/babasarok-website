import { describe, expect, it } from "vitest";
import { projectCatalogPromotions, type PromotionCandidate } from "./catalog-promotion";

const NOW = new Date("2026-12-14T12:00:00Z");

function candidate(overrides: Partial<PromotionCandidate> = {}): PromotionCandidate {
  return {
    id: 5,
    name: "Készletes akció",
    enabled: true,
    deletedAt: null,
    couponCode: null,
    startsAt: new Date("2026-12-01T00:00:00Z"),
    endsAt: new Date("2026-12-31T00:00:00Z"),
    channelIds: [1, 3],
    conditions: [
      {
        code: "contains_products",
        args: [
          { name: "minimum", value: "1" },
          { name: "productVariantIds", value: "[3212,3216]" },
        ],
      },
    ],
    actions: [
      {
        code: "products_percentage_discount",
        args: [
          { name: "discount", value: "20" },
          { name: "productVariantIds", value: "[3212,3216]" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("projectCatalogPromotions", () => {
  it("projects an active single-item variant percentage sale with absorbed condition", () => {
    expect(projectCatalogPromotions([candidate()], 3, NOW)).toEqual([
      {
        id: "5",
        name: "Készletes akció",
        kind: "percentage",
        scope: "item",
        value: 20,
        variantIds: ["3212", "3216"],
        facetValueIds: [],
        conditions: [],
      },
    ]);
  });

  it("intersects condition and action variant lists when they overlap", () => {
    const mismatched = candidate({
      conditions: [
        {
          code: "contains_products",
          args: [
            { name: "minimum", value: "1" },
            { name: "productVariantIds", value: "[3212,3226]" },
          ],
        },
      ],
      actions: [
        {
          code: "products_percentage_discount",
          args: [
            { name: "discount", value: "20" },
            { name: "productVariantIds", value: "[3212,3217]" },
          ],
        },
      ],
    });

    expect(projectCatalogPromotions([mismatched], 3, NOW)).toEqual([
      {
        id: "5",
        name: "Készletes akció",
        kind: "percentage",
        scope: "item",
        value: 20,
        variantIds: ["3212"],
        facetValueIds: [],
        conditions: [],
      },
    ]);
  });

  it("preserves disjoint condition and action variants as a conditional cross-product offer", () => {
    const crossSell = candidate({
      id: 6,
      name: "Párna mellé takaró -20%",
      conditions: [
        {
          code: "contains_products",
          args: [
            { name: "minimum", value: "1" },
            { name: "productVariantIds", value: "[100]" },
          ],
        },
      ],
      actions: [
        {
          code: "products_percentage_discount",
          args: [
            { name: "discount", value: "20" },
            { name: "productVariantIds", value: "[200]" },
          ],
        },
      ],
    });

    expect(projectCatalogPromotions([crossSell], 3, NOW)).toEqual([
      {
        id: "6",
        name: "Párna mellé takaró -20%",
        kind: "percentage",
        scope: "item",
        value: 20,
        variantIds: ["200"],
        facetValueIds: [],
        conditions: [
          {
            kind: "containsProducts",
            amount: null,
            taxInclusive: null,
            minimum: 1,
            variantIds: ["100"],
            facetValueIds: [],
            amountX: null,
            variantIdsX: [],
            amountY: null,
            variantIdsY: [],
          },
        ],
      },
    ]);
  });

  it("projects an unconditional product percentage sale", () => {
    const unconditional = candidate({ conditions: [] });

    expect(projectCatalogPromotions([unconditional], 3, NOW)).toEqual([
      {
        id: "5",
        name: "Készletes akció",
        kind: "percentage",
        scope: "item",
        value: 20,
        variantIds: ["3212", "3216"],
        facetValueIds: [],
        conditions: [],
      },
    ]);
  });

  it("projects a single-item facet percentage sale", () => {
    const facetSale = candidate({
      id: 9,
      name: "Téli akció",
      conditions: [
        {
          code: "at_least_n_with_facets",
          args: [
            { name: "minimum", value: "1" },
            { name: "facets", value: "[10,11]" },
          ],
        },
      ],
      actions: [
        {
          code: "facet_based_discount",
          args: [
            { name: "discount", value: "15" },
            { name: "facets", value: "[11,12]" },
          ],
        },
      ],
    });

    expect(projectCatalogPromotions([facetSale], 3, NOW)).toEqual([
      {
        id: "9",
        name: "Téli akció",
        kind: "percentage",
        scope: "item",
        value: 15,
        variantIds: [],
        facetValueIds: ["11"],
        conditions: [],
      },
    ]);
  });

  it("projects fixed-amount item discounts (order_line_fixed_discount) keeping their conditions", () => {
    const fixed = candidate({
      id: 20,
      name: "2000 Ft kedvezmény",
      conditions: [
        {
          code: "contains_products",
          args: [
            { name: "minimum", value: "1" },
            { name: "productVariantIds", value: "[3212]" },
          ],
        },
      ],
      actions: [
        {
          code: "order_line_fixed_discount",
          args: [{ name: "discount", value: "2000" }],
        },
      ],
    });

    expect(projectCatalogPromotions([fixed], 3, NOW)).toEqual([
      {
        id: "20",
        name: "2000 Ft kedvezmény",
        kind: "fixed",
        scope: "item",
        value: 2000,
        variantIds: [],
        facetValueIds: [],
        conditions: [
          {
            kind: "containsProducts",
            amount: null,
            taxInclusive: null,
            minimum: 1,
            variantIds: ["3212"],
            facetValueIds: [],
            amountX: null,
            variantIdsX: [],
            amountY: null,
            variantIdsY: [],
          },
        ],
      },
    ]);
  });

  it("projects storewide automatic order discounts and unconditional free shipping", () => {
    const promotions = [
      candidate({
        id: 14,
        name: "10% mindenre",
        conditions: [],
        actions: [{ code: "order_percentage_discount", args: [{ name: "discount", value: "10" }] }],
      }),
      candidate({
        id: 15,
        name: "3000 Ft minden rendelésből",
        conditions: [],
        actions: [{ code: "order_fixed_discount", args: [{ name: "discount", value: "3000" }] }],
      }),
      candidate({
        id: 16,
        name: "Ingyenes szállítás",
        conditions: [],
        actions: [{ code: "free_shipping", args: [] }],
      }),
    ];

    expect(projectCatalogPromotions(promotions, 3, NOW)).toEqual([
      {
        id: "14",
        name: "10% mindenre",
        kind: "percentage",
        scope: "order",
        value: 10,
        variantIds: [],
        facetValueIds: [],
        conditions: [],
      },
      {
        id: "15",
        name: "3000 Ft minden rendelésből",
        kind: "fixed",
        scope: "order",
        value: 3000,
        variantIds: [],
        facetValueIds: [],
        conditions: [],
      },
      {
        id: "16",
        name: "Ingyenes szállítás",
        kind: "freeShipping",
        scope: "shipping",
        value: 0,
        variantIds: [],
        facetValueIds: [],
        conditions: [],
      },
    ]);
  });

  it("projects order-threshold, multi-buy, buy-X-get-Y, and multi-action promotions", () => {
    const promotions = [
      candidate({
        id: 30,
        name: "Ingyenes szállítás 30 000 Ft felett",
        conditions: [
          {
            code: "minimum_order_amount",
            args: [
              { name: "amount", value: "30000" },
              { name: "taxInclusive", value: "true" },
            ],
          },
        ],
        actions: [{ code: "free_shipping", args: [] }],
      }),
      candidate({
        id: 31,
        name: "Vegyél 2-t, 15% kedvezmény",
        conditions: [
          {
            code: "contains_products",
            args: [
              { name: "minimum", value: "2" },
              { name: "productVariantIds", value: "[3212]" },
            ],
          },
        ],
        actions: [
          {
            code: "products_percentage_discount",
            args: [
              { name: "discount", value: "15" },
              { name: "productVariantIds", value: "[3212]" },
            ],
          },
          { code: "free_shipping", args: [] },
        ],
      }),
      candidate({
        id: 32,
        name: "2+1 ajándék",
        conditions: [
          {
            code: "buy_x_get_y_free",
            args: [
              { name: "amountX", value: "2" },
              { name: "variantIdsX", value: "[10]" },
              { name: "amountY", value: "1" },
              { name: "variantIdsY", value: "[11]" },
            ],
          },
        ],
        actions: [{ code: "buy_x_get_y_free", args: [] }],
      }),
    ];

    const projected = projectCatalogPromotions(promotions, 3, NOW);

    expect(projected).toHaveLength(4);
    expect(projected[0]).toMatchObject({
      id: "30",
      kind: "freeShipping",
      scope: "shipping",
      conditions: [{ kind: "minimumOrderAmount", amount: 30_000, taxInclusive: true }],
    });
    expect(projected[1]).toMatchObject({
      id: "31",
      kind: "percentage",
      scope: "item",
      value: 15,
      variantIds: ["3212"],
      conditions: [{ kind: "containsProducts", minimum: 2, variantIds: ["3212"] }],
    });
    expect(projected[2]).toMatchObject({
      id: "31",
      kind: "freeShipping",
      scope: "shipping",
      conditions: [{ kind: "containsProducts", minimum: 2, variantIds: ["3212"] }],
    });
    expect(projected[3]).toMatchObject({
      id: "32",
      kind: "buyXGetY",
      scope: "item",
      variantIds: ["11"],
      conditions: [
        { kind: "buyXGetY", amountX: 2, variantIdsX: ["10"], amountY: 1, variantIdsY: ["11"] },
      ],
    });
  });

  it("excludes disabled, deleted, exhausted, out-of-window, wrong-channel, and coupon promotions", () => {
    const promotions = [
      candidate({ id: 1, enabled: false }),
      candidate({ id: 2, deletedAt: new Date("2026-12-10T00:00:00Z") }),
      candidate({ id: 3, startsAt: new Date("2026-12-20T00:00:00Z") }),
      candidate({ id: 4, endsAt: new Date("2026-12-05T00:00:00Z") }),
      candidate({ id: 5, channelIds: [2] }),
      candidate({ id: 6, couponCode: "SALE20" }),
      candidate({ id: 7, exhausted: true }),
    ];

    expect(projectCatalogPromotions(promotions, 3, NOW)).toEqual([]);
  });

  it("excludes customer-group and product-set promotions", () => {
    const promotions = [
      candidate({
        id: 12,
        conditions: [{ code: "customer_group", args: [{ name: "customerGroupId", value: "1" }] }],
      }),
      candidate({
        id: 13,
        conditions: [{ code: "babasarok-product-set-members", args: [] }],
        actions: [{ code: "babasarok-product-set-discount", args: [] }],
      }),
    ];

    expect(projectCatalogPromotions(promotions, 3, NOW)).toEqual([]);
  });

  it("projects minimum_order_amount = 0 free shipping and rejects negative amounts", () => {
    const promotions = [
      candidate({
        id: 40,
        name: "Mindenkinek ingyenes szállítás",
        conditions: [
          {
            code: "minimum_order_amount",
            args: [
              { name: "amount", value: "0" },
              { name: "taxInclusive", value: "true" },
            ],
          },
        ],
        actions: [{ code: "free_shipping", args: [] }],
      }),
      candidate({
        id: 41,
        name: "Negatív küszöb",
        conditions: [
          {
            code: "minimum_order_amount",
            args: [
              { name: "amount", value: "-100" },
              { name: "taxInclusive", value: "true" },
            ],
          },
        ],
        actions: [{ code: "free_shipping", args: [] }],
      }),
    ];

    expect(projectCatalogPromotions(promotions, 3, NOW)).toEqual([
      {
        id: "40",
        name: "Mindenkinek ingyenes szállítás",
        kind: "freeShipping",
        scope: "shipping",
        value: 0,
        variantIds: [],
        facetValueIds: [],
        conditions: [
          {
            kind: "minimumOrderAmount",
            amount: 0,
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
      },
    ]);
  });
});
