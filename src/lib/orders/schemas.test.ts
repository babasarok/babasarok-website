import { describe, expect, it } from "vitest";
import { CustomerOrderSchema, CustomerOrderUpdateSchema } from "./schemas";

/** The pinned shop-API shape (docs/specs/customer-order-page.md), verbatim. */
const order = {
  code: "ABC123",
  state: "ArrangingPayment",
  currencyCode: "HUF",
  createdAt: "2026-12-13T10:00:00.000Z",
  paymentArrangement: "deposit",
  outstandingAmount: 5000,
  codRemainderAmount: null,
  totals: { subTotal: 11_000, shipping: 2500, totalWithTax: 13_500, depositAmount: 6000 },
  lines: [
    {
      id: "1",
      productName: "E2E Párna",
      productSlug: "e2e-parna",
      quantity: 1,
      unitPriceWithTax: 11_000,
      linePriceWithTax: 11_000,
      selections: "50x50",
    },
  ],
  payments: [
    {
      id: "p1",
      amount: 0,
      method: "barion",
      state: "Error",
      createdAt: "2026-12-13T10:05:00.000Z",
    },
  ],
  delivery: {
    method: "GLS házhozszállítás",
    trackingUrl: null,
    address: {
      fullName: "Teszt Elek",
      streetLine1: "Fő utca",
      streetLine2: "1",
      city: "Telkibánya",
      postcode: "3896",
      country: "Magyarország",
      phoneNumber: null,
    },
  },
  billing: null,
  updates: [
    {
      date: "2026-12-13T10:00:00.000Z",
      kind: "state",
      messageCode: "ORDER_PLACED",
      messageArgs: null,
      trackingUrl: null,
    },
  ],
  paymentOptions: [
    { method: "barion", amount: 5000 },
    { method: "bank-transfer", amount: 5000 },
  ],
};

describe("CustomerOrderSchema", () => {
  it("parses the pinned view", () => {
    expect(CustomerOrderSchema.parse(order)).toEqual(order);
  });

  it("keeps the optional parts optional", () => {
    const minimal = {
      ...order,
      paymentArrangement: null,
      codRemainderAmount: 4200,
      delivery: null,
      billing: null,
      payments: [],
      paymentOptions: [],
    };

    expect(CustomerOrderSchema.parse(minimal)).toEqual(minimal);
  });

  it("refuses a shape the backend does not pin", () => {
    expect(CustomerOrderSchema.safeParse({ ...order, outstandingAmount: "5000" }).success).toBe(
      false
    );
    expect(CustomerOrderSchema.safeParse({ ...order, totals: {} }).success).toBe(false);
    expect(CustomerOrderSchema.safeParse({ ...order, lines: "[]" }).success).toBe(false);
  });
});

describe("CustomerOrderUpdateSchema", () => {
  it("parses the five kinds with their coded messages and optional parts", () => {
    for (const kind of ["state", "payment", "modification", "shipping", "note"]) {
      expect(
        CustomerOrderUpdateSchema.parse({
          date: "2026-12-13T10:00:00.000Z",
          kind,
          messageCode: "CODE",
          messageArgs: '{"amount":"1 000 Ft"}',
          trackingUrl: "https://gls-group.eu/track",
        }).kind
      ).toBe(kind);
    }
  });

  it("accepts any message code (unknown codes degrade to the fallback wording)", () => {
    expect(
      CustomerOrderUpdateSchema.parse({
        date: "2026-12-13T10:00:00.000Z",
        kind: "state",
        messageCode: "BRAND_NEW_CODE",
        messageArgs: null,
        trackingUrl: null,
      }).messageCode
    ).toBe("BRAND_NEW_CODE");
  });
});
