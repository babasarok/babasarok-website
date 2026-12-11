import { describe, expect, it } from "vitest";
import type { AddressInput, OrderCustomFieldsInput, Result } from "./api";
import { createCheckoutSaves, type CheckoutSaves, type SaveApi } from "./checkoutSaves";
import type { BillingValues } from "./checkoutValues";
import type { Order, OrderAddress, ShippingQuote } from "./schemas";

const gls: ShippingQuote = {
  id: "8",
  name: "GLS",
  description: "",
  priceWithTax: 2500,
  customFields: {
    requiresAddress: true,
    requiresPickupPoint: false,
    deposit: 0,
    estimatedDeliveryDaysMin: 1,
    estimatedDeliveryDaysMax: 2,
  },
};

const none: OrderAddress = {
  fullName: null,
  company: null,
  streetLine1: null,
  streetLine2: null,
  postalCode: null,
  city: null,
  countryCode: null,
};

function toAddress(input: AddressInput): OrderAddress {
  return {
    fullName: input.fullName ?? null,
    company: input.company ?? null,
    streetLine1: input.streetLine1,
    streetLine2: input.streetLine2 ?? null,
    postalCode: input.postalCode ?? null,
    city: input.city ?? null,
    countryCode: input.countryCode,
  };
}

interface FakeShop {
  api: SaveApi;
  saves: CheckoutSaves;
  calls: string[];
  current: () => Order | null;
}

/** A fake shop API holding one order, answering every mutation with the updated order. */
function fakeShop(initial: Partial<Order> = {}): FakeShop {
  let order: Order = {
    id: "1",
    code: "ABC",
    state: "AddingItems",
    currencyCode: "HUF",
    totalQuantity: 1,
    subTotalWithTax: 0,
    shippingWithTax: 0,
    totalWithTax: 0,
    discounts: [],
    couponCodes: [],
    promotions: [],
    shippingLines: [],
    customer: {
      firstName: "Anna",
      lastName: "Kovács",
      emailAddress: "a@b.hu",
      phoneNumber: "+3630",
    },
    shippingAddress: none,
    billingAddress: none,
    customFields: { message: null, taxNumber: null, pickupPoint: null },
    lines: [],
    ...initial,
  };
  let live: Order | null = order;
  const calls: string[] = [];

  function respond(name: string, next: Order): Promise<Result<Order>> {
    calls.push(name);
    order = next;

    return Promise.resolve({ ok: true, value: next });
  }

  const api: SaveApi = {
    setCustomer: (input) =>
      respond("setCustomer", {
        ...order,
        customer: {
          firstName: input.firstName,
          lastName: input.lastName,
          emailAddress: input.emailAddress,
          phoneNumber: input.phoneNumber,
        },
      }),
    setShippingAddress: (input) =>
      respond("setShippingAddress", { ...order, shippingAddress: toAddress(input) }),
    setBillingAddress: (input) =>
      respond("setBillingAddress", { ...order, billingAddress: toAddress(input) }),
    unsetBillingAddress: () => respond("unsetBillingAddress", { ...order, billingAddress: none }),
    setShippingMethod: (id) =>
      respond("setShippingMethod", {
        ...order,
        shippingLines: [{ priceWithTax: 0, discountedPriceWithTax: 0, shippingMethod: { id } }],
      }),
    setOrderPickupPoint: (pointId) =>
      respond("setOrderPickupPoint", {
        ...order,
        customFields: {
          message: order.customFields?.message ?? null,
          taxNumber: order.customFields?.taxNumber ?? null,
          pickupPoint: {
            id: pointId,
            type: "parcel-shop",
            name: "SPAR",
            street: "Váci utca",
            houseNumber: "10",
            houseNumberInfo: null,
            city: "Budapest",
            zipCode: "1052",
            countryCode: "HU",
          },
        },
      }),
    setOrderCustomFields: (input: OrderCustomFieldsInput) =>
      respond("setOrderCustomFields", {
        ...order,
        customFields: {
          message: input.message ?? order.customFields?.message ?? null,
          taxNumber: input.taxNumber ?? order.customFields?.taxNumber ?? null,
          pickupPoint: order.customFields?.pickupPoint ?? null,
        },
      }),
  };

  const saves = createCheckoutSaves(api, {
    order: () => live,
    apply: (result) => {
      if (result.ok) {
        live = result.value;
      }

      return result;
    },
  });

  return { api, saves, calls, current: () => live };
}

const address = {
  street: "Fő u.",
  houseNumber: "1.",
  postalCode: "3894",
  city: "Telkibánya",
  country: "HU",
};

const ticked: BillingValues = {
  sameAsShipping: true,
  fullName: "",
  address: { street: "", houseNumber: "", postalCode: "", city: "", country: "HU" },
};

describe("createCheckoutSaves", () => {
  it("applies each response so the next save reads the updated order", async () => {
    const shop = fakeShop({ customer: null });

    void shop.saves.contact({
      lastName: "Teszt",
      firstName: "Elek",
      email: "e@b.hu",
      phone: "+3620",
    });
    void shop.saves.shipping(address);
    await shop.saves.settled();

    expect(shop.calls).toEqual(["setCustomer", "setShippingAddress"]);
    expect(shop.current()?.shippingAddress).toMatchObject({
      fullName: "Teszt Elek",
      streetLine2: "1.",
    });
  });

  it("keeps the stored delivery-address company when the delivery step is saved", async () => {
    const shop = fakeShop({
      shippingAddress: { ...none, streetLine1: "Régi u.", company: "Minta Kft." },
    });

    await shop.saves.shipping(address);

    expect(shop.current()?.shippingAddress?.company).toBe("Minta Kft.");
  });

  it("stores no billing address when ticked", async () => {
    const shop = fakeShop({
      shippingAddress: toAddress({ streetLine1: "Fő u.", countryCode: "HU" }),
      billingAddress: toAddress({
        fullName: "Régi",
        company: "Régi Kft.",
        streetLine1: "Piac tér",
        countryCode: "HU",
      }),
    });

    await shop.saves.billing(ticked, gls);

    expect(shop.calls).toEqual(["unsetBillingAddress"]);
    expect(shop.current()?.billingAddress?.streetLine1).toBeNull();
    expect(shop.current()?.shippingAddress?.company).toBeNull();
  });

  it("stores the split billing address without a company and leaves the delivery address alone", async () => {
    const shop = fakeShop({
      shippingAddress: toAddress({
        company: "Minta Kft.",
        streetLine1: "Fő u.",
        countryCode: "HU",
      }),
    });

    await shop.saves.billing(
      { ...ticked, sameAsShipping: false, fullName: "Számla Név", address },
      gls
    );

    expect(shop.calls).toEqual(["setBillingAddress"]);
    expect(shop.current()?.billingAddress).toMatchObject({
      fullName: "Számla Név",
      streetLine1: "Fő u.",
      company: null,
    });
    expect(shop.current()?.shippingAddress?.company).toBe("Minta Kft.");
  });

  it("does not resave an unchanged ticked billing step", async () => {
    const shop = fakeShop({
      shippingAddress: toAddress({
        company: "Minta Kft.",
        streetLine1: "Fő u.",
        countryCode: "HU",
      }),
    });

    await shop.saves.billing(ticked, gls);

    expect(shop.calls).toEqual([]);
  });

  it("reports whether the order took a delivery method", async () => {
    const shop = fakeShop();
    const refusing = createCheckoutSaves(
      {
        ...shop.api,
        setShippingMethod: () =>
          Promise.resolve({ ok: false, failure: { reason: "r", detail: "d" } }),
      },
      { order: shop.current, apply: (result) => result }
    );

    expect(await refusing.method("8")).toBe(false);
    expect(await shop.saves.method("8")).toBe(true);
  });

  it("queues the pickup point after the shipping method and stores it on the order", async () => {
    const shop = fakeShop();

    await shop.saves.method("8");
    const saved = await shop.saves.pickupPoint("1052-NOGROUPGRP01");

    expect(shop.calls).toEqual(["setShippingMethod", "setOrderPickupPoint"]);
    expect(saved).toEqual({ taken: true, refusal: null });
    expect(shop.current()?.customFields?.pickupPoint?.id).toBe("1052-NOGROUPGRP01");
  });

  it("reports the shop API's refusal reason when the point save is refused", async () => {
    const shop = fakeShop();
    const refusing = createCheckoutSaves(
      {
        ...shop.api,
        setOrderPickupPoint: () =>
          Promise.resolve({
            ok: false,
            failure: {
              reason: "errors.changeFailed",
              detail: "SetPickupPointRefusal: UNKNOWN_POINT",
            },
          }),
      },
      { order: shop.current, apply: (result) => result }
    );

    expect(await refusing.pickupPoint("gone")).toEqual({
      taken: false,
      refusal: "UNKNOWN_POINT",
    });
  });

  it("reports no refusal reason for failures without the shop API's refusal detail", async () => {
    const shop = fakeShop();
    const failing = createCheckoutSaves(
      {
        ...shop.api,
        setOrderPickupPoint: () =>
          Promise.resolve({
            ok: false,
            failure: { reason: "errors.server", detail: "HTTP 500: x" },
          }),
      },
      { order: shop.current, apply: (result) => result }
    );

    expect(await failing.pickupPoint("1052-NOGROUPGRP01")).toEqual({
      taken: false,
      refusal: null,
    });
  });

  it("does nothing without an active order", async () => {
    const shop = fakeShop();
    const saves = createCheckoutSaves(shop.api, { order: () => null, apply: (result) => result });

    await saves.message("szia");

    expect(shop.calls).toEqual([]);
  });
});
