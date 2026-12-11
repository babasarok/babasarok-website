import { describe, expect, it } from "vitest";
import { formatMoney } from "../../shared/currency";
import type { GlsAddress } from "./gls-client";
import type { PickupPointSnapshot } from "./gls-pickup-point";
import {
  glsLabelRequest,
  splitHouseNumber,
  type LabelOrder,
  type LabelRequestResult,
} from "./gls-label-request";

const sender: GlsAddress = {
  name: "Babasarok",
  street: "Fő utca",
  houseNumber: "1",
  city: "Telkibánya",
  zipCode: "3896",
  countryCode: "HU",
};

function order(overrides: Partial<LabelOrder> = {}): LabelOrder {
  return {
    code: "ORD-1",
    currencyCode: "HUF",
    totalWithTax: 21_000,
    state: "PaymentSettled",
    deposit: 0,
    shippingMethodCode: "gls-elore-utalas",
    shippingAddress: {
      fullName: "Teszt Címzett",
      streetLine1: "Váci utca",
      streetLine2: "10",
      city: "Budapest",
      postalCode: "1052",
      countryCode: "hu",
      phoneNumber: "+36301234567",
    },
    customerEmail: "cimzett@example.com",
    customerPhone: undefined,
    payments: [{ state: "Settled", amount: 21_000 }],
    lines: [
      { id: "1", quantity: 2 },
      { id: "2", quantity: 1 },
    ],
    fulfillments: [],
    pickupPoint: null,
    customerName: undefined,
    ...overrides,
  };
}

function refusal(result: LabelRequestResult): string {
  if (result.ok) {
    throw new Error("expected a refusal");
  }

  return result.reason;
}

const everyLine = [
  { orderLineId: "1", quantity: 2 },
  { orderLineId: "2", quantity: 1 },
];

describe("glsLabelRequest", () => {
  it("builds a prepaid parcel referenced by the order code, with the buyer as contact", () => {
    expect(glsLabelRequest(order(), everyLine, sender)).toEqual({
      ok: true,
      request: {
        clientReference: "ORD-1",
        content: "ORD-1",
        pickupAddress: sender,
        deliveryAddress: {
          name: "Teszt Címzett",
          street: "Váci utca",
          houseNumber: "10",
          city: "Budapest",
          zipCode: "1052",
          countryCode: "HU",
          contactName: "Teszt Címzett",
          contactPhone: "+36301234567",
          contactEmail: "cimzett@example.com",
        },
      },
    });
  });

  it("collects the outstanding total on a utánvét parcel", () => {
    const result = glsLabelRequest(
      order({
        shippingMethodCode: "gls-utanvet",
        payments: [
          { state: "Settled", amount: 6000 },
          { state: "Declined", amount: 15_000 },
        ],
      }),
      everyLine,
      sender
    );

    expect(result).toMatchObject({
      ok: true,
      request: { cashOnDelivery: { amount: 15_000, reference: "ORD-1", currency: "HUF" } },
    });
  });

  it("collects nothing on a fully paid utánvét order", () => {
    const result = glsLabelRequest(order({ shippingMethodCode: "gls-utanvet" }), everyLine, sender);

    expect(result.ok && result.request.cashOnDelivery).toBeUndefined();
  });

  it("refuses a deposit-bearing utánvét order before its deposit is recorded", () => {
    const result = glsLabelRequest(
      order({
        shippingMethodCode: "gls-utanvet",
        deposit: 6000,
        state: "ArrangingPayment",
        payments: [],
      }),
      everyLine,
      sender
    );

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.reason).toContain(
        `${formatMoney(6000, "HUF", "hu-HU")} előlege még nincs rögzítve`
      );
    }
  });

  it("words an unpaid deposit in the order currency", () => {
    const result = glsLabelRequest(
      order({
        currencyCode: "EUR",
        shippingMethodCode: "gls-utanvet",
        deposit: 1999,
        state: "ArrangingPayment",
        payments: [],
      }),
      everyLine,
      sender
    );

    expect(refusal(result)).toBe(
      `A(z) ORD-1 utánvéti rendelés ${formatMoney(1999, "EUR", "hu-HU")} előlege még nincs rögzítve — a címke csak a rögzített előleg után készülhet, különben a futár az előleget is beszedné.`
    );
  });

  it("collects the remainder after a recorded deposit", () => {
    const result = glsLabelRequest(
      order({
        shippingMethodCode: "gls-utanvet",
        deposit: 6000,
        state: "DepositPaid",
        payments: [{ state: "Settled", amount: 6000 }],
      }),
      everyLine,
      sender
    );

    expect(result.ok && result.request.cashOnDelivery?.amount).toBe(15_000);
  });

  it("subtracts settled refunds from covered payments when computing COD", () => {
    const result = glsLabelRequest(
      order({
        shippingMethodCode: "gls-utanvet",
        deposit: 6000,
        state: "DepositPaid",
        payments: [
          {
            state: "Settled",
            amount: 6000,
            refunds: [
              { state: "Settled", total: 2000 },
              { state: "Pending", total: 1000 },
              { state: "Failed", total: 1000 },
            ],
          },
        ],
      }),
      everyLine,
      sender
    );

    expect(result.ok && result.request.cashOnDelivery?.amount).toBe(17_000);
  });

  it("clamps a heavily refunded payment at zero rather than letting it go negative", () => {
    const result = glsLabelRequest(
      order({
        shippingMethodCode: "gls-utanvet",
        deposit: 6000,
        state: "DepositPaid",
        payments: [
          {
            state: "Settled",
            amount: 6000,
            refunds: [{ state: "Settled", total: 9000 }],
          },
        ],
      }),
      everyLine,
      sender
    );

    expect(result.ok && result.request.cashOnDelivery?.amount).toBe(21_000);
  });

  it("never collects on a prepaid order, even when unpaid", () => {
    const result = glsLabelRequest(order({ payments: [] }), everyLine, sender);

    expect(result.ok && result.request.cashOnDelivery).toBeUndefined();
  });

  it("falls back to the customer's phone", () => {
    const result = glsLabelRequest(
      order({
        shippingAddress: { ...order().shippingAddress, phoneNumber: " " },
        customerPhone: "+36709999999",
      }),
      everyLine,
      sender
    );

    expect(result).toMatchObject({
      ok: true,
      request: { deliveryAddress: { contactPhone: "+36709999999" } },
    });
  });

  it("refuses an order that is not delivered by GLS", () => {
    expect(glsLabelRequest(order({ shippingMethodCode: "szemelyes" }), everyLine, sender)).toEqual({
      ok: false,
      reason:
        "A(z) ORD-1 rendelés nem GLS-szállítású (szemelyes), ezért nem készülhet hozzá GLS-címke.",
    });
  });

  it("refuses a second label while a non-cancelled one exists", () => {
    const withLabel = order({ fulfillments: [{ handlerCode: "gls", state: "Pending" }] });

    expect(refusal(glsLabelRequest(withLabel, everyLine, sender))).toContain(
      "már készült GLS-címke"
    );
  });

  it("allows a new label after the previous one was cancelled", () => {
    const relabel = order({
      fulfillments: [
        { handlerCode: "gls", state: "Cancelled" },
        { handlerCode: "manual-fulfillment", state: "Pending" },
      ],
    });

    expect(glsLabelRequest(relabel, everyLine, sender).ok).toBe(true);
  });

  it("refuses a partial fulfillment", () => {
    expect(
      refusal(glsLabelRequest(order(), [{ orderLineId: "1", quantity: 1 }], sender))
    ).toContain("összes tételét");
  });

  it("names every missing address part", () => {
    const result = glsLabelRequest(
      order({ shippingAddress: { fullName: "Teszt Címzett", streetLine1: "", countryCode: "HU" } }),
      everyLine,
      sender
    );

    expect(result).toEqual({
      ok: false,
      reason: "A(z) ORD-1 rendelés szállítási címéből hiányzik: utca, település, irányítószám.",
    });
  });
});

describe("the Slovak delivery method", () => {
  const skAddress = {
    fullName: "Test Recipient",
    streetLine1: "Obchodná ulica",
    streetLine2: "10",
    city: "Bratislava",
    postalCode: "81101",
    countryCode: "sk",
    phoneNumber: "+421900123456",
  };

  it("labels a Slovak address under the Hungarian account, prepaid only", () => {
    const result = glsLabelRequest(
      order({
        currencyCode: "EUR",
        shippingMethodCode: "gls-sk-home",
        shippingAddress: skAddress,
        payments: [],
      }),
      everyLine,
      sender
    );

    expect(result).toMatchObject({
      ok: true,
      request: {
        deliveryAddress: { countryCode: "SK", city: "Bratislava", zipCode: "81101" },
      },
    });

    expect(result.ok && result.request.cashOnDelivery).toBeUndefined();
  });

  it("labels a Slovak method to a Hungarian address the same way — one account ships everywhere", () => {
    expect(
      glsLabelRequest(order({ shippingMethodCode: "gls-sk-home" }), everyLine, sender).ok
    ).toBe(true);
  });
});

describe("the csomagpont delivery method", () => {
  const spar: PickupPointSnapshot = {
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

  /** The point checkout: the customer is in, the delivery address is not. */
  function pointOrder(overrides: Partial<LabelOrder> = {}): LabelOrder {
    return order({
      shippingMethodCode: "gls-csomagpont",
      shippingAddress: {
        fullName: "",
        streetLine1: "",
        streetLine2: "",
        city: "",
        postalCode: "",
        countryCode: "",
      },
      pickupPoint: spar,
      customerName: "Kovács Béla",
      customerPhone: "+36709999999",
      ...overrides,
    });
  }

  it("labels the parcel at the chosen csomagpont, the buyer as the contact", () => {
    const withAddress = pointOrder({
      shippingAddress: {
        fullName: "Teszt Címzett",
        streetLine1: "Váci utca",
        streetLine2: "10",
        city: "Budapest",
        postalCode: "1052",
        countryCode: "hu",
        phoneNumber: "+36301234567",
      },
    });

    expect(glsLabelRequest(withAddress, everyLine, sender)).toEqual({
      ok: true,
      request: {
        clientReference: "ORD-1",
        content: "ORD-1",
        pickupAddress: sender,
        deliveryAddress: {
          name: "SPAR",
          street: "Váci utca",
          houseNumber: "10",
          city: "Budapest",
          zipCode: "1052",
          countryCode: "HU",
          contactName: "Teszt Címzett",
          contactPhone: "+36301234567",
          contactEmail: "cimzett@example.com",
        },
        dropOffPointId: "1052-NOGROUPGRP01",
      },
    });
  });

  it("falls back to the customer's name and phone when the buyer's address has none", () => {
    const result = glsLabelRequest(pointOrder(), everyLine, sender);

    expect(result.ok && result.request.deliveryAddress).toMatchObject({
      name: "SPAR",
      city: "Budapest",
      zipCode: "1052",
      contactName: "Kovács Béla",
      contactPhone: "+36709999999",
      contactEmail: "cimzett@example.com",
    });
    expect(result.ok && result.request.dropOffPointId).toBe("1052-NOGROUPGRP01");
  });

  it("refuses a point order whose buyer has no phone", () => {
    expect(glsLabelRequest(pointOrder({ customerPhone: " " }), everyLine, sender)).toEqual({
      ok: false,
      reason:
        "A(z) ORD-1 rendelés csomagponti kézbesítéséhez a vevő adataiból hiányzik: telefonszám.",
    });
  });

  it("names every missing buyer contact part", () => {
    const result = glsLabelRequest(
      pointOrder({ customerName: " ", customerPhone: " " }),
      everyLine,
      sender
    );

    expect(result).toEqual({
      ok: false,
      reason:
        "A(z) ORD-1 rendelés csomagponti kézbesítéséhez a vevő adataiból hiányzik: név, telefonszám.",
    });
  });

  it("refuses a point order without a recorded csomagpont", () => {
    expect(glsLabelRequest(pointOrder({ pickupPoint: null }), everyLine, sender)).toEqual({
      ok: false,
      reason:
        "A(z) ORD-1 rendeléshez nincs rögzítve csomagpont, ezért nem készülhet hozzá GLS-címke.",
    });
  });

  it("names every missing csomagpont part", () => {
    const incomplete = pointOrder({ pickupPoint: { ...spar, id: " ", name: "", zipCode: "" } });

    expect(glsLabelRequest(incomplete, everyLine, sender)).toEqual({
      ok: false,
      reason:
        "A(z) ORD-1 rendelés csomagpontjának adataiból hiányzik: azonosító, név, irányítószám.",
    });
  });

  it("never collects on a point order, even when unpaid", () => {
    const result = glsLabelRequest(pointOrder({ payments: [] }), everyLine, sender);

    expect(result.ok && result.request.cashOnDelivery).toBeUndefined();
  });

  it("leaves a home-delivery order's label alone when a point is recorded on it", () => {
    const result = glsLabelRequest(
      order({ pickupPoint: spar, customerName: "Kovács Béla" }),
      everyLine,
      sender
    );

    expect(result).toEqual({
      ok: true,
      request: {
        clientReference: "ORD-1",
        content: "ORD-1",
        pickupAddress: sender,
        deliveryAddress: {
          name: "Teszt Címzett",
          street: "Váci utca",
          houseNumber: "10",
          city: "Budapest",
          zipCode: "1052",
          countryCode: "HU",
          contactName: "Teszt Címzett",
          contactPhone: "+36301234567",
          contactEmail: "cimzett@example.com",
        },
      },
    });
  });
});

describe("splitHouseNumber", () => {
  it.each([
    ["10", { houseNumber: "10" }],
    ["12/A", { houseNumber: "12", houseNumberInfo: "/A" }],
    ["5. 2. em. 3.", { houseNumber: "5", houseNumberInfo: "2. em. 3." }],
    ["5.", { houseNumber: "5" }],
    [" 7 B ", { houseNumber: "7", houseNumberInfo: "B" }],
    ["hrsz. 123", { houseNumberInfo: "hrsz. 123" }],
    ["0", { houseNumberInfo: "0" }],
    ["", {}],
  ])("%j", (input, expected) => {
    expect(splitHouseNumber(input)).toEqual(expected);
  });
});
