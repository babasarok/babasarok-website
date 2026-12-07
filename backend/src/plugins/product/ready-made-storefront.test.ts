import { describe, expect, it } from "vitest";
import {
  AddToStorefrontInputSchema,
  SetStorefrontPricesInputSchema,
  namedStorefrontCodes,
  storefrontChannelCode,
  storefrontCodes,
  storefrontAdditionPlan,
  validateStorefrontPrices,
  validateStorefrontPriceEdits,
  type StorefrontProductMembership,
} from "./ready-made-storefront";

describe("storefrontCodes", () => {
  it("lists every storefront in the record's order, HU first", () => {
    expect(storefrontCodes()).toEqual(["hu", "eur"]);
    expect(namedStorefrontCodes()).toEqual(["eur"]);
  });

  it("resolves the channel code behind both channel kinds", () => {
    expect(storefrontChannelCode("hu")).toBe("hu");
    expect(storefrontChannelCode("eur")).toBe("eur");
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

describe("validateStorefrontPriceEdits", () => {
  const productVariantIds = new Set([1, 2, 3]);
  const assignedVariantIds = new Set([2, 3]);

  it("accepts the changed prices of assigned variants", () => {
    const validation = validateStorefrontPriceEdits(productVariantIds, assignedVariantIds, [
      { variantId: 2, price: 14_990 },
      { variantId: 3, price: 0 },
    ]);

    expect(validation).toEqual({
      kind: "valid",
      prices: new Map([
        [2, 14_990],
        [3, 0],
      ]),
    });
  });

  it("refuses an empty price list", () => {
    const validation = validateStorefrontPriceEdits(productVariantIds, assignedVariantIds, []);

    expect(validation).toEqual({ kind: "invalid", error: { kind: "empty" } });
  });

  it("refuses a variant id that does not belong to the product", () => {
    const validation = validateStorefrontPriceEdits(productVariantIds, assignedVariantIds, [
      { variantId: 99, price: 100 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "foreign-variant", variantId: 99 },
    });
  });

  it("refuses a repeated variant id", () => {
    const validation = validateStorefrontPriceEdits(productVariantIds, assignedVariantIds, [
      { variantId: 2, price: 100 },
      { variantId: 2, price: 200 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "duplicate-variant", variantId: 2 },
    });
  });

  it("refuses a variant the storefront's channel does not carry", () => {
    const validation = validateStorefrontPriceEdits(productVariantIds, assignedVariantIds, [
      { variantId: 1, price: 100 },
    ]);

    expect(validation).toEqual({
      kind: "invalid",
      error: { kind: "not-assigned", variantId: 1 },
    });
  });
});

describe("SetStorefrontPricesInputSchema", () => {
  it("coerces the GraphQL id strings and accepts zero prices", () => {
    const parsed = SetStorefrontPricesInputSchema.parse({
      productId: "12",
      storefrontCode: "hu",
      prices: [{ variantId: "34", price: 0 }],
    });

    expect(parsed).toEqual({
      productId: 12,
      storefrontCode: "hu",
      prices: [{ variantId: 34, price: 0 }],
    });
  });

  it("refuses a negative price", () => {
    expect(() =>
      SetStorefrontPricesInputSchema.parse({
        productId: "12",
        storefrontCode: "hu",
        prices: [{ variantId: "34", price: -1 }],
      })
    ).toThrow();
  });

  it("refuses a fractional price", () => {
    expect(() =>
      SetStorefrontPricesInputSchema.parse({
        productId: "12",
        storefrontCode: "hu",
        prices: [{ variantId: "34", price: 19.99 }],
      })
    ).toThrow();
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
