import { describe, expect, it } from "vitest";
import {
  couponDiscounts,
  isCouponEffective,
  shippingDiscountLabels,
  subtotalBeforeCoupons,
  subtotalBeforeDiscounts,
  summaryDiscounts,
} from "./coupons";
import type { Order, OrderLine } from "./schemas";

// Seam: the shop API's grouped order discounts (set promotions, free shipping
// and coupon promotions all mixed together) vs. what the summary attributes to
// each applied coupon code.

const order = (over: Partial<Order>): Order => ({
  id: "1",
  code: "ABC",
  state: "AddingItems",
  currencyCode: "HUF",
  totalQuantity: 1,
  subTotalWithTax: 10_000,
  shippingWithTax: 0,
  totalWithTax: 10_000,
  discounts: [],
  couponCodes: [],
  promotions: [],
  shippingLines: [],
  customer: null,
  shippingAddress: null,
  billingAddress: null,
  customFields: null,
  lines: [],
  ...over,
});

describe("couponDiscounts", () => {
  it("sums the order discounts behind each applied coupon code", () => {
    const result = couponDiscounts(
      order({
        couponCodes: ["TEVE10", "HUSZ"],
        promotions: [
          { id: "5", couponCode: "TEVE10" },
          { id: "7", couponCode: "HUSZ" },
        ],
        discounts: [
          { description: "d1", amountWithTax: -600, adjustmentSource: "PROMOTION:5" },
          { description: "d2", amountWithTax: -400, adjustmentSource: "PROMOTION:5" },
          { description: "d3", amountWithTax: -2000, adjustmentSource: "PROMOTION:7" },
        ],
      })
    );

    expect(result).toEqual([
      { code: "TEVE10", amountWithTax: -1000 },
      { code: "HUSZ", amountWithTax: -2000 },
    ]);
  });

  it("counts only the coupon when a set discount sits in the same order", () => {
    const result = couponDiscounts(
      order({
        couponCodes: ["TEVE10"],
        promotions: [
          { id: "5", couponCode: "TEVE10" },
          { id: "9", couponCode: null },
        ],
        discounts: [
          { description: "coupon", amountWithTax: -1000, adjustmentSource: "PROMOTION:5" },
          { description: "set", amountWithTax: -3000, adjustmentSource: "PROMOTION:9" },
        ],
      })
    );

    expect(result).toEqual([{ code: "TEVE10", amountWithTax: -1000 }]);
  });

  it("reports no amount for a code whose promotion produced no discount", () => {
    const result = couponDiscounts(
      order({
        couponCodes: ["TEVE10"],
        promotions: [{ id: "5", couponCode: "TEVE10" }],
        discounts: [],
      })
    );

    expect(result).toEqual([{ code: "TEVE10", amountWithTax: 0 }]);
  });

  it("lists no coupons without applied codes", () => {
    expect(
      couponDiscounts(
        order({
          promotions: [{ id: "5", couponCode: null }],
          discounts: [
            { description: "set", amountWithTax: -3000, adjustmentSource: "PROMOTION:5" },
          ],
        })
      )
    ).toEqual([]);
  });
});

describe("subtotalBeforeCoupons", () => {
  it("puts the coupon amounts back onto the subtotal", () => {
    const placed = order({
      couponCodes: ["TEVE10"],
      promotions: [{ id: "5", couponCode: "TEVE10" }],
      discounts: [{ description: "coupon", amountWithTax: -1500, adjustmentSource: "PROMOTION:5" }],
    });

    expect(subtotalBeforeCoupons(placed)).toBe(11_500);
  });

  it("is the order's subtotal without coupons", () => {
    expect(subtotalBeforeCoupons(order({}))).toBe(10_000);
  });
});

function line(over: Partial<OrderLine> = {}): OrderLine {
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
      id: "3212",
      name: "Babafészek",
      options: [],
      product: {
        slug: "babafeszek",
        name: "Babafészek",
        featuredAsset: null,
        productDefinition: null,
        productionTimeDays: 7,
      },
    },
    ...over,
  };
}

describe("summaryDiscounts and subtotalBeforeDiscounts", () => {
  it("lists automatic item-level and order-level promotions alongside coupons", () => {
    const active = order({
      subTotalWithTax: 7200,
      couponCodes: ["TEVE10"],
      promotions: [
        { id: "5", couponCode: null },
        { id: "7", couponCode: "TEVE10" },
      ],
      lines: [
        line({
          linePriceWithTax: 10_000,
          discountedLinePriceWithTax: 8000,
          discounts: [
            {
              description: "Készletes akció",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:5",
            },
            {
              description: "10% kupon",
              amountWithTax: -800,
              adjustmentSource: "PROMOTION:7",
            },
          ],
        }),
      ],
    });

    expect(summaryDiscounts(active)).toEqual([
      { key: "PROMOTION:5", code: null, label: "Készletes akció", amountWithTax: -2000 },
      { key: "PROMOTION:7", code: "TEVE10", label: "10% kupon", amountWithTax: -800 },
    ]);
    expect(subtotalBeforeDiscounts(active)).toBe(10_000);
  });

  it("excludes set discounts and shipping-only promotions", () => {
    const active = order({
      subTotalWithTax: 8000,
      promotions: [
        { id: "9", couponCode: null },
        { id: "12", couponCode: null },
      ],
      discounts: [
        { description: "Szett", amountWithTax: -2000, adjustmentSource: "PROMOTION:9" },
        {
          description: "Ingyenes szállítás",
          amountWithTax: -2500,
          adjustmentSource: "PROMOTION:12",
        },
      ],
      setDiscounts: [
        {
          groupId: "9",
          title: "Szett",
          amount: 2000,
          lines: [{ orderLineId: "1", units: 1 }],
        },
      ],
      lines: [
        line({
          linePriceWithTax: 10_000,
          discountedLinePriceWithTax: 8000,
          discounts: [
            { description: "Szett", amountWithTax: -2000, adjustmentSource: "PROMOTION:9" },
          ],
        }),
      ],
    });

    expect(summaryDiscounts(active)).toEqual([]);
    expect(subtotalBeforeDiscounts(active)).toBe(8000);
  });

  it("treats empty-string couponCode from Vendure dashboard saves as an automatic promotion", () => {
    const active = order({
      subTotalWithTax: 8000,
      promotions: [{ id: "5", couponCode: "" }],
      lines: [
        line({
          linePriceWithTax: 10_000,
          discountedLinePriceWithTax: 8000,
          discounts: [
            {
              description: "Készletes akció",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:5",
            },
          ],
        }),
      ],
    });

    expect(summaryDiscounts(active)).toEqual([
      { key: "PROMOTION:5", code: null, label: "Készletes akció", amountWithTax: -2000 },
    ]);
  });

  it("sums the same promotion across multiple order lines", () => {
    const active = order({
      subTotalWithTax: 16_000,
      promotions: [{ id: "5", couponCode: null }],
      lines: [
        line({
          id: "1",
          discounts: [
            {
              description: "Készletes akció",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:5",
            },
          ],
        }),
        line({
          id: "2",
          discounts: [
            {
              description: "Készletes akció",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:5",
            },
          ],
        }),
      ],
    });

    expect(summaryDiscounts(active)).toEqual([
      { key: "PROMOTION:5", code: null, label: "Készletes akció", amountWithTax: -4000 },
    ]);
    expect(subtotalBeforeDiscounts(active)).toBe(20_000);
  });
});

describe("isCouponEffective", () => {
  it("is true when a coupon produces an order, line, or shipping discount", () => {
    const withShipping = order({
      couponCodes: ["FREESHIP"],
      promotions: [{ id: "12", couponCode: "FREESHIP" }],
      shippingLines: [
        {
          priceWithTax: 2000,
          discountedPriceWithTax: 0,
          discounts: [
            {
              description: "Ingyenes szállítás",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:12",
            },
          ],
          shippingMethod: { id: "1" },
        },
      ],
    });

    expect(isCouponEffective(withShipping, "FREESHIP")).toBe(true);
  });

  it("is false when a valid coupon currently yields 0 discount", () => {
    const unmet = order({
      couponCodes: ["MIN50K"],
      promotions: [],
      discounts: [],
    });

    expect(isCouponEffective(unmet, "MIN50K")).toBe(false);
  });
});

describe("shippingDiscountLabels", () => {
  it("returns unique descriptions of negative shipping line discounts", () => {
    const active = order({
      shippingLines: [
        {
          priceWithTax: 2000,
          discountedPriceWithTax: 0,
          discounts: [
            {
              description: "Ingyenes szállítás",
              amountWithTax: -2000,
              adjustmentSource: "PROMOTION:12",
            },
            {
              description: "Ingyenes szállítás",
              amountWithTax: -500,
              adjustmentSource: "PROMOTION:13",
            },
          ],
          shippingMethod: { id: "1" },
        },
      ],
    });

    expect(shippingDiscountLabels(active)).toEqual(["Ingyenes szállítás"]);
  });
});
