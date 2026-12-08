import { describe, expect, it } from "vitest";
import { couponDiscounts, subtotalBeforeCoupons } from "./coupons";
import type { Order } from "./schemas";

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

  it("ignores the free-shipping discount of a promotion without a coupon code", () => {
    const result = couponDiscounts(
      order({
        couponCodes: ["TEVE10"],
        promotions: [
          { id: "5", couponCode: "TEVE10" },
          { id: "11", couponCode: null },
        ],
        discounts: [
          { description: "coupon", amountWithTax: -1000, adjustmentSource: "PROMOTION:5" },
          { description: "Free shipping", amountWithTax: -1490, adjustmentSource: "PROMOTION:11" },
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
