import { describe, expect, it } from "vitest";
import {
  AddToStorefrontInputSchema,
  namedStorefrontChannelCode,
  namedStorefrontCodes,
  storefrontAdditionPlan,
  validateStorefrontPrices,
  type StorefrontProductMembership,
} from "./ready-made-storefront";

describe("namedStorefrontCodes", () => {
  it("lists the storefronts whose channel is a named one", () => {
    expect(namedStorefrontCodes()).toEqual(["eur"]);
  });

  it("resolves the named storefronts' channel code, null for the default", () => {
    expect(namedStorefrontChannelCode("eur")).toBe("eur");
    expect(namedStorefrontChannelCode("hu")).toBeNull();
  });
});

describe("storefrontAdditionPlan", () => {
  const membership = (
    productAssigned: boolean,
    variants: Array<[number, boolean]>
  ): StorefrontProductMembership => ({
    productAssigned,
    variants: variants.map(([variantId, assigned]) => ({ variantId, assigned })),
  });

  it("adds every variant when the product is not in the storefront", () => {
    expect(
      storefrontAdditionPlan(
        membership(false, [
          [1, false],
          [2, false],
        ])
      )
    ).toEqual({
      kind: "add",
      variantIds: [1, 2],
    });
  });

  it("adds only the missing variants when the product is partially in", () => {
    expect(
      storefrontAdditionPlan(
        membership(true, [
          [1, true],
          [2, false],
        ])
      )
    ).toEqual({
      kind: "add",
      variantIds: [2],
    });
  });

  it("refuses a product that is already fully in", () => {
    expect(storefrontAdditionPlan(membership(true, [[1, true]]))).toEqual({ kind: "fully-in" });
  });

  it("refuses the inconsistent state of an unassigned product with assigned variants", () => {
    expect(storefrontAdditionPlan(membership(false, [[1, true]]))).toEqual({
      kind: "inconsistent",
    });
  });

  it("adds a variant-less product alone", () => {
    expect(storefrontAdditionPlan(membership(false, []))).toEqual({ kind: "add", variantIds: [] });
  });
});

describe("validateStorefrontPrices", () => {
  const plan = { kind: "add" as const, variantIds: [2, 3] };
  const productVariantIds = new Set([1, 2, 3]);

  it("accepts one price per missing variant", () => {
    const validation = validateStorefrontPrices(plan, productVariantIds, [
      { variantId: 2, price: 1999 },
      { variantId: 3, price: 0 },
    ]);

    expect(validation).toEqual({
      kind: "valid",
      prices: new Map([
        [2, 1999],
        [3, 0],
      ]),
    });
  });

  it("refuses a variant id that does not belong to the product", () => {
    const validation = validateStorefrontPrices(plan, productVariantIds, [
      { variantId: 99, price: 100 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "foreign-variant", variantId: 99 },
    });
  });

  it("refuses a price for a variant the storefront already has", () => {
    const validation = validateStorefrontPrices(plan, productVariantIds, [
      { variantId: 1, price: 100 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "already-assigned", variantId: 1 },
    });
  });

  it("refuses a repeated variant id", () => {
    const validation = validateStorefrontPrices(plan, productVariantIds, [
      { variantId: 2, price: 100 },
      { variantId: 2, price: 200 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "duplicate-variant", variantId: 2 },
    });
  });

  it("refuses a missing variant without a price", () => {
    const validation = validateStorefrontPrices(plan, productVariantIds, [
      { variantId: 2, price: 100 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "missing-price", variantId: 3 },
    });
  });
});

describe("AddToStorefrontInputSchema", () => {
  it("coerces the GraphQL id strings and accepts zero prices", () => {
    const parsed = AddToStorefrontInputSchema.parse({
      productId: "12",
      storefrontCode: "eur",
      prices: [{ variantId: "34", price: 0 }],
    });

    expect(parsed).toEqual({
      productId: 12,
      storefrontCode: "eur",
      prices: [{ variantId: 34, price: 0 }],
    });
  });

  it("refuses a negative price", () => {
    expect(() =>
      AddToStorefrontInputSchema.parse({
        productId: "12",
        storefrontCode: "eur",
        prices: [{ variantId: "34", price: -1 }],
      })
    ).toThrow();
  });

  it("refuses a fractional price", () => {
    expect(() =>
      AddToStorefrontInputSchema.parse({
        productId: "12",
        storefrontCode: "eur",
        prices: [{ variantId: "34", price: 19.99 }],
      })
    ).toThrow();
  });
});
