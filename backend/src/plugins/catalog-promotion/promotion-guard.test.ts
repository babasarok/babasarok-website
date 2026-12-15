import { describe, expect, it } from "vitest";
import { validatePromotionSave, type PromotionGuardInput } from "./promotion-guard";

function promo(overrides: Partial<PromotionGuardInput> = {}): PromotionGuardInput {
  return {
    enabled: true,
    couponCode: null,
    perCustomerUsageLimit: null,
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

describe("validatePromotionSave", () => {
  it("accepts valid single-item, cross-sell, threshold, BXGY, and coupon promotions", () => {
    expect(validatePromotionSave(promo())).toBeNull();

    // Disjoint cross-sell A -> B
    expect(
      validatePromotionSave(
        promo({
          actions: [
            {
              code: "products_percentage_discount",
              args: [
                { name: "discount", value: "20" },
                { name: "productVariantIds", value: "[9999]" },
              ],
            },
          ],
        })
      )
    ).toBeNull();

    // Buy X Get Y with paired condition + action
    expect(
      validatePromotionSave(
        promo({
          conditions: [{ code: "buy_x_get_y_free", args: [] }],
          actions: [{ code: "buy_x_get_y_free", args: [] }],
        })
      )
    ).toBeNull();

    // Coupon promotion with multiple conditions
    expect(
      validatePromotionSave(
        promo({
          couponCode: "SAVE10",
          conditions: [
            { code: "minimum_order_amount", args: [{ name: "amount", value: "20000" }] },
            {
              code: "contains_products",
              args: [
                { name: "minimum", value: "1" },
                { name: "productVariantIds", value: "[3212]" },
              ],
            },
          ],
          actions: [
            { code: "order_percentage_discount", args: [{ name: "discount", value: "10" }] },
          ],
        })
      )
    ).toBeNull();
  });

  it("blocks perCustomerUsageLimit, customer_group, and order_line_fixed_discount", () => {
    expect(validatePromotionSave(promo({ perCustomerUsageLimit: 1 }))).not.toBeNull();
    expect(
      validatePromotionSave(promo({ conditions: [{ code: "customer_group", args: [] }] }))
    ).not.toBeNull();
    expect(
      validatePromotionSave(
        promo({
          actions: [
            { code: "order_line_fixed_discount", args: [{ name: "discount", value: "2000" }] },
          ],
        })
      )
    ).not.toBeNull();
  });

  it("blocks enabled promotions with no actions", () => {
    expect(validatePromotionSave(promo({ enabled: true, actions: [] }))).not.toBeNull();
    expect(validatePromotionSave(promo({ enabled: false, actions: [] }))).toBeNull();
  });

  it("blocks unpaired or combined buy_x_get_y_free", () => {
    expect(
      validatePromotionSave(
        promo({
          conditions: [{ code: "buy_x_get_y_free", args: [] }],
          actions: [{ code: "free_shipping", args: [] }],
        })
      )
    ).not.toBeNull();
    expect(
      validatePromotionSave(
        promo({
          conditions: [
            { code: "buy_x_get_y_free", args: [] },
            { code: "minimum_order_amount", args: [{ name: "amount", value: "10000" }] },
          ],
          actions: [{ code: "buy_x_get_y_free", args: [] }],
        })
      )
    ).not.toBeNull();
  });

  it("blocks multiple conditions on automatic promotions", () => {
    expect(
      validatePromotionSave(
        promo({
          conditions: [
            { code: "minimum_order_amount", args: [{ name: "amount", value: "20000" }] },
            {
              code: "contains_products",
              args: [
                { name: "minimum", value: "2" },
                { name: "productVariantIds", value: "[3212]" },
              ],
            },
          ],
        })
      )
    ).not.toBeNull();
  });

  it("blocks partial variant-list mismatches and disjoint facet cross-sells", () => {
    expect(
      validatePromotionSave(
        promo({
          actions: [
            {
              code: "products_percentage_discount",
              args: [
                { name: "discount", value: "20" },
                { name: "productVariantIds", value: "[3212,9999]" },
              ],
            },
          ],
        })
      )
    ).not.toBeNull();

    expect(
      validatePromotionSave(
        promo({
          conditions: [
            {
              code: "at_least_n_with_facets",
              args: [
                { name: "minimum", value: "1" },
                { name: "facets", value: "[10]" },
              ],
            },
          ],
          actions: [
            {
              code: "facet_based_discount",
              args: [
                { name: "discount", value: "15" },
                { name: "facets", value: "[20]" },
              ],
            },
          ],
        })
      )
    ).not.toBeNull();
  });

  it("leaves product-set promotions to SetPromotionGuardInterceptor", () => {
    expect(
      validatePromotionSave(
        promo({
          conditions: [{ code: "babasarok-product-set-members", args: [] }],
          actions: [{ code: "babasarok-product-set-discount", args: [] }],
        })
      )
    ).toBeNull();
  });
});
