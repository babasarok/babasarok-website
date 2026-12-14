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
  it("projects an active single-item variant percentage sale", () => {
    expect(projectCatalogPromotions([candidate()], 3, NOW)).toEqual([
      {
        id: "5",
        name: "Készletes akció",
        kind: "percentage",
        value: 20,
        variantIds: ["3212", "3216"],
        facetValueIds: [],
      },
    ]);
  });

  it("intersects condition and action variant lists when they differ", () => {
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
        value: 20,
        variantIds: ["3212"],
        facetValueIds: [],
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
        value: 20,
        variantIds: ["3212", "3216"],
        facetValueIds: [],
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
        value: 15,
        variantIds: [],
        facetValueIds: ["11"],
      },
    ]);
  });

  it("excludes disabled, deleted, out-of-window, wrong-channel, and coupon promotions", () => {
    const promotions = [
      candidate({ id: 1, enabled: false }),
      candidate({ id: 2, deletedAt: new Date("2026-12-10T00:00:00Z") }),
      candidate({ id: 3, startsAt: new Date("2026-12-20T00:00:00Z") }),
      candidate({ id: 4, endsAt: new Date("2026-12-05T00:00:00Z") }),
      candidate({ id: 5, channelIds: [2] }),
      candidate({ id: 6, couponCode: "SALE20" }),
    ];

    expect(projectCatalogPromotions(promotions, 3, NOW)).toEqual([]);
  });

  it("excludes multi-buy, order-level, set, minimum-order, and customer-group promotions", () => {
    const promotions = [
      candidate({
        id: 10,
        conditions: [
          {
            code: "contains_products",
            args: [
              { name: "minimum", value: "2" },
              { name: "productVariantIds", value: "[3212]" },
            ],
          },
        ],
      }),
      candidate({
        id: 11,
        conditions: [{ code: "minimum_order_amount", args: [{ name: "amount", value: "30000" }] }],
      }),
      candidate({
        id: 12,
        conditions: [{ code: "customer_group", args: [{ name: "customerGroupId", value: "1" }] }],
      }),
      candidate({
        id: 13,
        conditions: [{ code: "babasarok-product-set-members", args: [] }],
        actions: [{ code: "babasarok-product-set-discount", args: [] }],
      }),
      candidate({
        id: 14,
        conditions: [],
        actions: [{ code: "order_percentage_discount", args: [{ name: "discount", value: "10" }] }],
      }),
      candidate({
        id: 15,
        conditions: [],
        actions: [{ code: "free_shipping", args: [] }],
      }),
    ];

    expect(projectCatalogPromotions(promotions, 3, NOW)).toEqual([]);
  });
});
