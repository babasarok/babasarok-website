import { describe, expect, it } from "vitest";
import {
  hasLiveGlsFulfillment,
  hasPostaShippingMethod,
  hasProductSetDiscount,
  hasSettledCodRemainder,
  isReturnedOrder,
  isUnpaidOrder,
  wrongChannelMessage,
} from "./order-notices";

const postaShipping = {
  state: "ArrangingPayment",
  shippingLines: [{ shippingMethod: { code: "posta" } }],
};

const storefrontChannel = { id: "3", code: "babasarok-shop" };
const defaultChannel = { id: "1", code: "__default_channel__" };

describe("hasPostaShippingMethod", () => {
  it("is true for a Posta shipping line on any non-cancelled, non-delivered order", () => {
    expect(hasPostaShippingMethod(postaShipping)).toBe(true);
    expect(hasPostaShippingMethod({ ...postaShipping, state: "PaymentSettled" })).toBe(true);
    expect(hasPostaShippingMethod({ ...postaShipping, state: "Shipped" })).toBe(true);
    expect(hasPostaShippingMethod({ ...postaShipping, state: "PartiallyDelivered" })).toBe(true);
  });

  it("finds Posta on any shipping line, not just the first", () => {
    const order = {
      state: "ArrangingPayment",
      shippingLines: [{ shippingMethod: { code: "gls" } }, { shippingMethod: { code: "posta" } }],
    };

    expect(hasPostaShippingMethod(order)).toBe(true);
  });

  it("is false for Cancelled and Delivered orders", () => {
    expect(hasPostaShippingMethod({ ...postaShipping, state: "Cancelled" })).toBe(false);
    expect(hasPostaShippingMethod({ ...postaShipping, state: "Delivered" })).toBe(false);
  });

  it("is false without a Posta shipping method", () => {
    expect(
      hasPostaShippingMethod({
        state: "ArrangingPayment",
        shippingLines: [{ shippingMethod: { code: "gls" } }],
      })
    ).toBe(false);
    expect(hasPostaShippingMethod({ state: "ArrangingPayment", shippingLines: [] })).toBe(false);
    expect(hasPostaShippingMethod({ state: "ArrangingPayment" })).toBe(false);
    expect(
      hasPostaShippingMethod({
        state: "ArrangingPayment",
        shippingLines: [{ shippingMethod: null }],
      })
    ).toBe(false);
  });

  it("is false for entities it cannot parse", () => {
    expect(hasPostaShippingMethod(null)).toBe(false);
    expect(hasPostaShippingMethod({})).toBe(false);
    expect(hasPostaShippingMethod("order")).toBe(false);
    expect(hasPostaShippingMethod({ state: 42 })).toBe(false);
  });
});

describe("isUnpaidOrder", () => {
  it("is true while the order is in ArrangingPayment", () => {
    expect(isUnpaidOrder({ state: "ArrangingPayment" })).toBe(true);
  });

  it("is false for any other state", () => {
    expect(isUnpaidOrder({ state: "PaymentSettled" })).toBe(false);
    expect(isUnpaidOrder({ state: "Shipped" })).toBe(false);
    expect(isUnpaidOrder({ state: "Delivered" })).toBe(false);
  });

  it("is false for entities it cannot parse", () => {
    expect(isUnpaidOrder(null)).toBe(false);
    expect(isUnpaidOrder({})).toBe(false);
  });
});

describe("isReturnedOrder", () => {
  it("is true while the order is in Returned", () => {
    expect(isReturnedOrder({ state: "Returned" })).toBe(true);
  });

  it("is false for any other state", () => {
    expect(isReturnedOrder({ state: "Delivered" })).toBe(false);
    expect(isReturnedOrder({ state: "Cancelled" })).toBe(false);
  });

  it("is false for entities it cannot parse", () => {
    expect(isReturnedOrder(null)).toBe(false);
    expect(isReturnedOrder({})).toBe(false);
  });
});

describe("hasLiveGlsFulfillment", () => {
  it("is true for a GLS fulfillment that is neither Cancelled nor Delivered", () => {
    expect(hasLiveGlsFulfillment({ fulfillments: [{ method: "GLS", state: "Created" }] })).toBe(
      true
    );
    expect(hasLiveGlsFulfillment({ fulfillments: [{ method: "GLS", state: "Shipped" }] })).toBe(
      true
    );
  });

  it("is true when the fulfillment carries no state", () => {
    expect(hasLiveGlsFulfillment({ fulfillments: [{ method: "GLS" }] })).toBe(true);
  });

  it("is false when every GLS fulfillment is Cancelled or Delivered", () => {
    expect(hasLiveGlsFulfillment({ fulfillments: [{ method: "GLS", state: "Cancelled" }] })).toBe(
      false
    );
    expect(hasLiveGlsFulfillment({ fulfillments: [{ method: "GLS", state: "Delivered" }] })).toBe(
      false
    );
    expect(
      hasLiveGlsFulfillment({
        fulfillments: [
          { method: "GLS", state: "Delivered" },
          { method: "GLS", state: "Cancelled" },
        ],
      })
    ).toBe(false);
  });

  it("is false for non-GLS fulfillments", () => {
    expect(hasLiveGlsFulfillment({ fulfillments: [{ method: "posta", state: "Shipped" }] })).toBe(
      false
    );
    expect(hasLiveGlsFulfillment({ fulfillments: [] })).toBe(false);
    expect(hasLiveGlsFulfillment({})).toBe(false);
  });

  it("is false for entities it cannot parse", () => {
    expect(hasLiveGlsFulfillment(null)).toBe(false);
    expect(hasLiveGlsFulfillment({ fulfillments: "nope" })).toBe(false);
  });
});

describe("wrongChannelMessage", () => {
  it("refuses when the order's storefront channel differs from the active channel", () => {
    const message = wrongChannelMessage({ channels: [storefrontChannel] }, "1");

    expect(message).toContain("„babasarok-shop”");
    expect(message).toContain("Válts a dashboardban");
  });

  it("resolves the storefront channel over the default channel", () => {
    const message = wrongChannelMessage({ channels: [defaultChannel, storefrontChannel] }, "1");

    expect(message).toContain("„babasarok-shop”");
  });

  it("names the default channel when the order was placed there", () => {
    const message = wrongChannelMessage({ channels: [defaultChannel] }, "3");

    expect(message).toContain("az alapértelmezett csatornára");
  });

  it("is undefined when the active channel prices the order", () => {
    expect(wrongChannelMessage({ channels: [storefrontChannel] }, "3")).toBeUndefined();
    expect(
      wrongChannelMessage({ channels: [defaultChannel, storefrontChannel] }, "3")
    ).toBeUndefined();
  });

  it("is undefined while no active channel is known", () => {
    expect(wrongChannelMessage({ channels: [storefrontChannel] })).toBeUndefined();
  });

  it("is undefined without channels or for entities it cannot parse", () => {
    expect(wrongChannelMessage({}, "1")).toBeUndefined();
    expect(wrongChannelMessage(null, "1")).toBeUndefined();
    expect(wrongChannelMessage({ channels: [{ id: 1, code: "x" }] }, "1")).toBeUndefined();
  });
});

describe("hasSettledCodRemainder", () => {
  it("is true for a settled cod-remainder payment", () => {
    expect(
      hasSettledCodRemainder({ payments: [{ method: "cod-remainder", state: "Settled" }] })
    ).toBe(true);
  });

  it("is false when the cod-remainder payment is not settled", () => {
    expect(
      hasSettledCodRemainder({ payments: [{ method: "cod-remainder", state: "Pending" }] })
    ).toBe(false);
    expect(
      hasSettledCodRemainder({ payments: [{ method: "cod-remainder", state: "Error" }] })
    ).toBe(false);
  });

  it("is false when a settled payment uses another method", () => {
    expect(hasSettledCodRemainder({ payments: [{ method: "barion", state: "Settled" }] })).toBe(
      false
    );
    expect(hasSettledCodRemainder({ payments: [] })).toBe(false);
    expect(hasSettledCodRemainder({})).toBe(false);
  });

  it("is false for entities it cannot parse", () => {
    expect(hasSettledCodRemainder(null)).toBe(false);
    expect(hasSettledCodRemainder({ payments: 3 })).toBe(false);
  });
});

describe("hasProductSetDiscount", () => {
  it("is true when a product-set promotion discounted at least one order line", () => {
    const order = {
      lines: [
        {
          discounts: [{ adjustmentSource: "PROMOTION:4", amountWithTax: -1500, type: "PROMOTION" }],
        },
      ],
    };

    expect(
      hasProductSetDiscount(order, [
        { id: "4", actions: [{ code: "babasarok-product-set-discount" }] },
      ])
    ).toBe(true);
  });

  it("is false for non-set automatic promotions even when they discount multiple lines", () => {
    const order = {
      lines: [
        {
          discounts: [{ adjustmentSource: "PROMOTION:5", amountWithTax: -2000, type: "PROMOTION" }],
        },
        {
          discounts: [{ adjustmentSource: "PROMOTION:5", amountWithTax: -1500, type: "PROMOTION" }],
        },
      ],
    };

    expect(
      hasProductSetDiscount(order, [
        { id: "5", actions: [{ code: "products_percentage_discount" }] },
      ])
    ).toBe(false);
  });
});
