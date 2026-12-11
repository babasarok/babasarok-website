import { describe, expect, it } from "vitest";
import { OrderSchema } from "./schemas";

/** One order response the way the shop API returns it (the E2E probe's shape). */
function orderResponse(customFields: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "2",
    code: "RG7ETGJ13FY8ZQLN",
    state: "AddingItems",
    currencyCode: "HUF",
    totalQuantity: 1,
    subTotalWithTax: 9000,
    shippingWithTax: 0,
    totalWithTax: 9000,
    discounts: [],
    couponCodes: [],
    promotions: [],
    shippingLines: [],
    customer: null,
    shippingAddress: {
      fullName: null,
      company: null,
      streetLine1: null,
      streetLine2: null,
      postalCode: null,
      city: null,
      countryCode: null,
    },
    billingAddress: null,
    customFields,
    lines: [],
  };
}

const UNSET_POINT_STRUCT = {
  id: null,
  type: null,
  name: null,
  street: null,
  houseNumber: null,
  houseNumberInfo: null,
  city: null,
  zipCode: null,
  countryCode: null,
};

describe("OrderSchema customFields.pickupPoint", () => {
  it("folds the API's all-null struct into null", () => {
    const parsed = OrderSchema.parse(
      orderResponse({ message: null, taxNumber: null, pickupPoint: UNSET_POINT_STRUCT })
    );

    expect(parsed.customFields?.pickupPoint).toBeNull();
  });

  it("keeps a plain null as null", () => {
    const parsed = OrderSchema.parse(
      orderResponse({ message: null, taxNumber: null, pickupPoint: null })
    );

    expect(parsed.customFields?.pickupPoint).toBeNull();
  });

  it("keeps the buyer's chosen point", () => {
    const point = {
      id: "1052-NOGROUPGRP01",
      type: "parcel-shop",
      name: "SPAR",
      street: "Váci utca",
      houseNumber: "10",
      houseNumberInfo: null,
      city: "Budapest",
      zipCode: "1052",
      countryCode: "HU",
    };
    const parsed = OrderSchema.parse(
      orderResponse({ message: null, taxNumber: null, pickupPoint: point })
    );

    expect(parsed.customFields?.pickupPoint).toEqual(point);
  });
});
