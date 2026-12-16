import { describe, expect, it } from "vitest";
import type { Order } from "@/lib/basket/schemas";
import {
  buildInitiateCheckoutPayload,
  buildOrderMetaPayload,
  readBrowserMetaContext,
} from "./metaEvents";

function sampleOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "1",
    code: "BS-2026-0099",
    state: "AddingItems",
    currencyCode: "HUF",
    totalQuantity: 3,
    subTotalWithTax: 25_000,
    shippingWithTax: 2500,
    totalWithTax: 27_500,
    discounts: [],
    couponCodes: [],
    promotions: [],
    shippingLines: [],
    customer: null,
    shippingAddress: null,
    billingAddress: null,
    customFields: {
      message: null,
      taxNumber: null,
      pickupPoint: null,
    },
    lines: [
      {
        id: "line-1",
        quantity: 2,
        unitPriceWithTax: 10_000,
        linePriceWithTax: 20_000,
        discountedLinePriceWithTax: 18_000,
        discounts: [],
        customFields: { selections: "{}", lengthCm: null },
        invalidReason: null,
        setState: null,
        productVariant: {
          id: "42",
          name: "Párna",
          options: [],
          product: {
            slug: "parna",
            name: "Párna",
            featuredAsset: null,
            productDefinition: null,
            productionTimeDays: 5,
          },
        },
      },
      {
        id: "line-2",
        quantity: 1,
        unitPriceWithTax: 7000,
        linePriceWithTax: 7000,
        discountedLinePriceWithTax: 7000,
        discounts: [],
        customFields: { selections: "{}", lengthCm: null },
        invalidReason: null,
        setState: null,
        productVariant: {
          id: "43",
          name: "Takaró",
          options: [],
          product: {
            slug: "takaro",
            name: "Takaró",
            featuredAsset: null,
            productDefinition: null,
            productionTimeDays: 5,
          },
        },
      },
    ],
    ...overrides,
  };
}

describe("readBrowserMetaContext", () => {
  it("returns nulls when marketing consent is not granted", () => {
    expect(
      readBrowserMetaContext(
        "_fbp=fb.1.1596403881668.1116446470; _fbc=fb.1.1554763741205.IwAR0_abc",
        "?fbclid=Click123",
        "Mozilla/5.0",
        false
      )
    ).toEqual({
      metaFbp: null,
      metaFbc: null,
      metaUserAgent: null,
    });
  });

  it("extracts valid handles and user agent when marketing consent is granted", () => {
    expect(
      readBrowserMetaContext(
        "_fbp=fb.1.1596403881668.1116446470; _fbc=fb.1.1554763741205.IwAR0_abc",
        "",
        "Mozilla/5.0 (Test)",
        true
      )
    ).toEqual({
      metaFbp: "fb.1.1596403881668.1116446470",
      metaFbc: "fb.1.1554763741205.IwAR0_abc",
      metaUserAgent: "Mozilla/5.0 (Test)",
    });
  });
});

describe("Meta order payload builders", () => {
  it("builds Purchase payload without num_items and with discounted unit item_price", () => {
    const payload = buildOrderMetaPayload(sampleOrder());

    expect(payload).toEqual({
      content_type: "product",
      content_ids: ["42", "43"],
      contents: [
        { id: "42", quantity: 2, item_price: 9000 },
        { id: "43", quantity: 1, item_price: 7000 },
      ],
      currency: "HUF",
      value: 27_500,
    });
    expect("num_items" in payload).toBe(false);
  });

  it("builds InitiateCheckout payload with num_items and converts EUR minor units", () => {
    const payload = buildInitiateCheckoutPayload(
      sampleOrder({
        currencyCode: "EUR",
        totalWithTax: 8950,
        totalQuantity: 3,
      })
    );

    expect(payload.currency).toBe("EUR");
    expect(payload.value).toBe(89.5);
    expect(payload.num_items).toBe(3);
  });
});
