import { describe, expect, it } from "vitest";
import type { AddressValues, CheckoutValues } from "./checkoutValues";
import { entryStep, shippingCheck } from "./readiness";
import type { PickupPoint, ShippingQuote } from "./schemas";
import { layoutSteps } from "./steps";

const EMPTY_ADDRESS: AddressValues = {
  country: "",
  postalCode: "",
  city: "",
  street: "",
  houseNumber: "",
};

const POINT_METHOD: ShippingQuote = {
  id: "gls-point",
  name: "GLS CsomagPont / CsomagAutomata",
  description: "",
  priceWithTax: 2500,
  customFields: {
    requiresAddress: false,
    requiresPickupPoint: true,
    deposit: 0,
    estimatedDeliveryDaysMin: 1,
    estimatedDeliveryDaysMax: 2,
  },
};

const POINT: PickupPoint = {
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

const COMPLETE_VALUES: CheckoutValues = {
  contact: {
    firstName: "Elek",
    lastName: "Teszt",
    email: "teszt@example.com",
    phone: "+36301234567",
  },
  address: EMPTY_ADDRESS,
  billing: {
    sameAsShipping: false,
    fullName: "Teszt Elek",
    address: {
      country: "HU",
      postalCode: "3896",
      city: "Telkibánya",
      street: "Fő utca",
      houseNumber: "1",
    },
  },
  message: "",
};

describe("pickup-point readiness", () => {
  it("blocks shippingCheck when the method requires a pickup point and none is chosen", () => {
    expect(shippingCheck(EMPTY_ADDRESS, POINT_METHOD)).toEqual({
      field: "pickupPoint",
      message: "blockers.pickupPoint",
    });
    expect(shippingCheck(EMPTY_ADDRESS, POINT_METHOD, null)).toEqual({
      field: "pickupPoint",
      message: "blockers.pickupPoint",
    });
  });

  it("passes shippingCheck when a pickup point is present", () => {
    expect(shippingCheck(EMPTY_ADDRESS, POINT_METHOD, POINT)).toBeUndefined();
  });

  it("clamps entryStep back to shipping when a point method has no chosen point", () => {
    const wide = layoutSteps(true);

    expect(entryStep(COMPLETE_VALUES, wide, POINT_METHOD)).toBe("shipping");
    expect(entryStep(COMPLETE_VALUES, wide, POINT_METHOD, "billing", undefined, null)).toBe(
      "shipping"
    );
    expect(entryStep(COMPLETE_VALUES, wide, POINT_METHOD, "review", "bank-transfer", null)).toBe(
      "shipping"
    );
  });

  it("allows entryStep past shipping once a pickup point is present", () => {
    const wide = layoutSteps(true);

    expect(entryStep(COMPLETE_VALUES, wide, POINT_METHOD, undefined, undefined, POINT)).toBe(
      "payment"
    );
    expect(entryStep(COMPLETE_VALUES, wide, POINT_METHOD, "review", "bank-transfer", POINT)).toBe(
      "review"
    );
  });
});
