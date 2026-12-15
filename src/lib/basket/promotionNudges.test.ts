import { describe, expect, it } from "vitest";
import type { CatalogPromotion } from "@/lib/catalog/mappers";
import type { Order, OrderLine } from "./schemas";
import { promotionNudges } from "./promotionNudges";

function line(overrides: Partial<OrderLine> = {}): OrderLine {
  return {
    id: "1",
    quantity: 1,
    unitPriceWithTax: 10_000,
    linePriceWithTax: 10_000,
    discountedLinePriceWithTax: 10_000,
    discounts: [],
    customFields: null,
    invalidReason: null,
    productVariant: {
      id: "100",
      name: "Párna",
      options: [],
      product: {
        slug: "parna",
        name: "Párna",
        featuredAsset: null,
        productDefinition: null,
        productionTimeDays: 7,
      },
    },
    ...overrides,
  };
}

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "1",
    code: "ABC",
    state: "AddingItems",
    currencyCode: "HUF",
    totalQuantity: 1,
    subTotal: 8000,
    subTotalWithTax: 10_000,
    shippingWithTax: 2000,
    totalWithTax: 12_000,
    discounts: [],
    couponCodes: [],
    promotions: [],
    shippingLines: [],
    customer: null,
    shippingAddress: null,
    billingAddress: null,
    customFields: null,
    lines: [line()],
    ...overrides,
  };
}

function promo(overrides: Partial<CatalogPromotion> = {}): CatalogPromotion {
  return {
    id: "30",
    name: "Ingyenes szállítás",
    kind: "freeShipping",
    scope: "shipping",
    value: 0,
    variantIds: [],
    facetValueIds: [],
    conditions: [],
    ...overrides,
  };
}

describe("promotionNudges", () => {
  it("computes spend-more nudges respecting taxInclusive", () => {
    const thresholdGross = promo({
      id: "30",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 25_000,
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
    const thresholdNet = promo({
      id: "31",
      name: "Nettó küszöb",
      kind: "percentage",
      scope: "order",
      value: 10,
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 10_000,
          taxInclusive: false,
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

    expect(promotionNudges(order(), [thresholdGross, thresholdNet])).toEqual([
      {
        key: "30-freeShipping-shipping-spend",
        promotionId: "30",
        name: "Ingyenes szállítás",
        kind: "spendMore",
        remaining: 15_000,
        reward: { kind: "freeShipping" },
      },
      {
        key: "31-percentage-order-spend",
        promotionId: "31",
        name: "Nettó küszöb",
        kind: "spendMore",
        remaining: 2000,
        reward: { kind: "percentage", value: 10 },
      },
    ]);
  });

  it("nudges multi-quantity and Buy X Get Y offers", () => {
    const multiBuy = promo({
      id: "40",
      name: "Vegyél 3-at",
      kind: "percentage",
      scope: "item",
      value: 15,
      variantIds: ["100"],
      conditions: [
        {
          kind: "containsProducts",
          amount: null,
          taxInclusive: null,
          minimum: 3,
          variantIds: ["100"],
          facetValueIds: [],
          amountX: null,
          variantIdsX: [],
          amountY: null,
          variantIdsY: [],
        },
      ],
    });
    const bxgy = promo({
      id: "41",
      name: "1+1 ajándék",
      kind: "buyXGetY",
      scope: "item",
      variantIds: ["200"],
      conditions: [
        {
          kind: "buyXGetY",
          amount: null,
          taxInclusive: null,
          minimum: null,
          variantIds: [],
          facetValueIds: [],
          amountX: 1,
          variantIdsX: ["100"],
          amountY: 1,
          variantIdsY: ["200"],
        },
      ],
    });

    expect(promotionNudges(order(), [multiBuy, bxgy])).toEqual([
      {
        key: "40-percentage-item-qty",
        promotionId: "40",
        name: "Vegyél 3-at",
        kind: "addMoreQuantity",
        remaining: 2,
        reward: { kind: "percentage", value: 15 },
      },
      {
        key: "41-bxgy-y",
        promotionId: "41",
        name: "1+1 ajándék",
        kind: "addRewardItem",
        remainingY: 1,
        variantIdsY: ["200"],
      },
    ]);
  });

  it("skips promotions that are already applied to the order", () => {
    const threshold = promo({
      id: "30",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 25_000,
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
    const applied = order({
      shippingLines: [
        {
          priceWithTax: 2000,
          discountedPriceWithTax: 0,
          discounts: [
            {
              description: "Ingyenes szállítás",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:30",
            },
          ],
          shippingMethod: { id: "1" },
        },
      ],
    });

    expect(promotionNudges(applied, [threshold])).toEqual([]);
  });

  it("shows only the lowest-threshold free-shipping nudge when multiple are active", () => {
    const regular = promo({
      id: "30",
      name: "Ingyenes szállítás 25 000 Ft-tól",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 25_000,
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
    const weekend = promo({
      id: "31",
      name: "Hétvégi ingyenes szállítás 15 000 Ft-tól",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 15_000,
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

    expect(promotionNudges(order(), [regular, weekend])).toEqual([
      {
        key: "31-freeShipping-shipping-spend",
        promotionId: "31",
        name: "Hétvégi ingyenes szállítás 15 000 Ft-tól",
        kind: "spendMore",
        remaining: 5000,
        reward: { kind: "freeShipping" },
      },
    ]);
  });

  it("suppresses higher free-shipping nudges when a lower or 0 Ft free-shipping promo is already met", () => {
    const regular = promo({
      id: "30",
      name: "Ingyenes szállítás 25 000 Ft-tól",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 25_000,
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
    const freeForAll = promo({
      id: "32",
      name: "Hétvégi ingyenes szállítás",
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
    });

    expect(promotionNudges(order(), [regular, freeForAll])).toEqual([]);
  });

  it("suppresses free-shipping nudges when a 0 Ft shipping method is selected", () => {
    const regular = promo({
      id: "30",
      name: "Ingyenes szállítás 25 000 Ft-tól",
      conditions: [
        {
          kind: "minimumOrderAmount",
          amount: 25_000,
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
    const pickupOrder = order({
      shippingWithTax: 0,
      shippingLines: [
        {
          priceWithTax: 0,
          discountedPriceWithTax: 0,
          discounts: [],
          shippingMethod: { id: "pickup" },
        },
      ],
    });

    expect(promotionNudges(pickupOrder, [regular])).toEqual([]);
  });
});
