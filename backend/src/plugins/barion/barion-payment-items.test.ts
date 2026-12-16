import { describe, expect, it } from "vitest";
import {
  barionAdditionalPaymentStartRequest,
  barionDepositStartRequest,
  barionLocale,
  barionPhoneNumber,
  barionReconcilePlan,
  barionSettlePlan,
  barionStartRequest,
  coveredByPayments,
  depositItemName,
} from "./barion-payment-items";

describe("barionReconcilePlan", () => {
  it("settles a Processing row on a fresh Succeeded state", () => {
    expect(barionReconcilePlan("Processing", "Succeeded")).toEqual({ kind: "settle" });
  });

  it("marks the row's verdict on a fresh Failed or Expired state", () => {
    expect(barionReconcilePlan("Processing", "Failed")).toEqual({ kind: "mark", status: "Failed" });
    expect(barionReconcilePlan("Processing", "Expired")).toEqual({
      kind: "mark",
      status: "Expired",
    });
  });

  it("does nothing while the gateway has no verdict", () => {
    expect(barionReconcilePlan("Processing", "Pending")).toEqual({ kind: "none" });
  });

  it("converges once: a row that already carries a verdict never re-converges", () => {
    expect(barionReconcilePlan("Succeeded", "Succeeded")).toEqual({ kind: "none" });
    expect(barionReconcilePlan("Failed", "Failed")).toEqual({ kind: "none" });
    expect(barionReconcilePlan("Expired", "Expired")).toEqual({ kind: "none" });
  });

  it("settles a switched row the buyer paid anyway — the money is real", () => {
    expect(barionReconcilePlan("Switched", "Succeeded")).toEqual({ kind: "settle" });
    expect(barionReconcilePlan("Switched", "Expired")).toEqual({ kind: "none" });
    expect(barionReconcilePlan("Switched", "Failed")).toEqual({ kind: "none" });
    expect(barionReconcilePlan("Switched", "Pending")).toEqual({ kind: "none" });
  });
});

describe("barionSettlePlan", () => {
  const orderId = "7";
  const paymentId = "pay-2";

  type PlanOrder = {
    id: string;
    state: string;
    totalWithTax: number;
    payments: {
      state: string;
      amount: number;
      transactionId: string | null;
      refunds?: { state: string; total: number }[];
    }[];
  };

  function order(overrides: Partial<PlanOrder> = {}): PlanOrder {
    return {
      id: orderId,
      state: "ArrangingPayment",
      totalWithTax: 21_500,
      payments: [],
      ...overrides,
    };
  }

  it("records the full payment into an ArrangingPayment order", () => {
    expect(barionSettlePlan(order(), "full", paymentId)).toEqual({
      kind: "record",
      order: order(),
      deposit: false,
    });
  });

  it("records the deposit payment and moves the order to DepositPaid", () => {
    expect(barionSettlePlan(order(), "deposit", paymentId)).toEqual({
      kind: "record",
      order: order(),
      deposit: true,
    });
  });

  it("treats this payment already on the order as a duplicate callback", () => {
    const recorded = order({
      state: "PaymentSettled",
      payments: [{ state: "Settled", amount: 21_500, transactionId: paymentId }],
    });

    expect(barionSettlePlan(recorded, "full", paymentId)).toEqual({ kind: "duplicate" });
  });

  it("refuses another payment into a covered order — the buyer paid twice", () => {
    const covered = order({
      state: "PaymentSettled",
      payments: [{ state: "Settled", amount: 21_500, transactionId: "pay-1" }],
    });

    expect(barionSettlePlan(covered, "full", paymentId)).toEqual({
      kind: "notNeeded",
      orderState: "PaymentSettled",
    });
  });

  it("refuses a second deposit into an order whose deposit is recorded", () => {
    const depositPaid = order({
      state: "DepositPaid",
      payments: [{ state: "Settled", amount: 6000, transactionId: "pay-1" }],
    });

    expect(barionSettlePlan(depositPaid, "deposit", paymentId)).toEqual({
      kind: "notNeeded",
      orderState: "DepositPaid",
    });
  });

  it("records nothing into an order that no longer takes payments", () => {
    const cancelled = order({ state: "Cancelled" });

    expect(barionSettlePlan(cancelled, "full", paymentId)).toEqual({
      kind: "unrecordableState",
      orderState: "Cancelled",
    });
  });

  it("records the deficit payment into an ArrangingAdditionalPayment order", () => {
    const collecting = order({
      state: "ArrangingAdditionalPayment",
      payments: [{ state: "Settled", amount: 6000, transactionId: "pay-1" }],
    });

    expect(barionSettlePlan(collecting, "additional", paymentId)).toEqual({
      kind: "record",
      order: collecting,
      deposit: false,
    });
  });

  it("refuses a payment into an ArrangingAdditionalPayment order that is covered again", () => {
    const covered = order({
      state: "ArrangingAdditionalPayment",
      payments: [
        { state: "Settled", amount: 6000, transactionId: "pay-deposit" },
        { state: "Settled", amount: 15_500, transactionId: "pay-part" },
      ],
    });

    expect(barionSettlePlan(covered, "additional", paymentId)).toEqual({
      kind: "notNeeded",
      orderState: "ArrangingAdditionalPayment",
    });
  });

  it("reads the refund-adjusted coverage: a settled refund's deficit is still collectable", () => {
    const refunded = order({
      state: "ArrangingAdditionalPayment",
      totalWithTax: 21_500,
      payments: [
        {
          state: "Settled",
          amount: 21_500,
          transactionId: "pay-1",
          refunds: [{ state: "Settled", total: 3000 }],
        },
      ],
    });

    expect(barionSettlePlan(refunded, "additional", paymentId)).toEqual({
      kind: "record",
      order: refunded,
      deposit: false,
    });
  });

  it("reports a vanished order", () => {
    expect(barionSettlePlan(null, "full", paymentId)).toEqual({ kind: "missingOrder" });
  });
});

describe("coveredByPayments", () => {
  it("counts only payments that are not Error, Declined or Cancelled", () => {
    expect(
      coveredByPayments({
        totalWithTax: 21_500,
        payments: [
          { state: "Settled", amount: 15_000 },
          { state: "Declined", amount: 10_000 },
        ],
      })
    ).toBe(false);

    expect(
      coveredByPayments({
        totalWithTax: 21_500,
        payments: [
          { state: "Settled", amount: 15_000 },
          { state: "Settled", amount: 6500 },
        ],
      })
    ).toBe(true);
  });
});

describe("barionDepositStartRequest", () => {
  const options = {
    orderCode: "ABCD1234",
    attempt: 1,
    payeeEmail: "bolt@babasarok.test",
    redirectUrl: "https://babasarok.net/payment/confirmation?orderCode=ABCD1234",
    callbackUrl: "https://api.babasarok.net/payments/barion/callback",
    brandName: "Babasarok",
  };

  const order = {
    code: "ABCD1234",
    currencyCode: "HUF",
    languageCode: "hu",
    totalWithTax: 21_500,
    shippingWithTax: 3500,
    lines: [
      { name: "Párna", description: "Anyag: pamut", quantity: 1, proratedLinePriceWithTax: 18_000 },
    ],
    customer: {
      emailAddress: "vevo@example.com",
      fullName: "Kovács Béla",
      phoneNumber: "+36301234567",
    },
    shippingAddress: {
      fullName: "Kovács Béla",
      countryCode: "HU",
      city: "Telkibánya",
      street: "Fő u.",
      street2: "1.",
      zipCode: "3894",
    },
  };

  it("charges the deposit as the single bare deposit line", () => {
    const request = barionDepositStartRequest(order, 6000, options);

    expect(request.total).toBe(6000);

    const itemSum = request.items.reduce((sum, item) => sum + item.total, 0);

    expect(itemSum).toBe(request.total);
    expect(request.items).toHaveLength(1);
    expect(request.items[0]?.name).toContain("Előleg");
    expect(request.items[0]?.name).toContain("ABCD1234");
  });

  it("carries a description — the gateway rejects items without one", () => {
    const request = barionDepositStartRequest(order, 6000, options);

    expect(request.items[0]?.description).toContain("ABCD1234");
    expect(request.items[0]?.description?.length).toBeGreaterThan(0);
  });
});

describe("barionAdditionalPaymentStartRequest", () => {
  const options = {
    orderCode: "ABCD1234",
    attempt: 1,
    payeeEmail: "bolt@babasarok.test",
    redirectUrl: "https://babasarok.net/hu/orders/ABCD1234",
    callbackUrl: "https://api.babasarok.net/payments/barion/callback",
    brandName: "Babasarok",
  };

  const order = {
    code: "ABCD1234",
    currencyCode: "HUF",
    languageCode: "hu",
    totalWithTax: 21_500,
    shippingWithTax: 3500,
    lines: [
      { name: "Párna", description: "Anyag: pamut", quantity: 1, proratedLinePriceWithTax: 18_000 },
    ],
    customer: {
      emailAddress: "vevo@example.com",
      fullName: "Kovács Béla",
      phoneNumber: "+36301234567",
    },
    shippingAddress: null,
  };

  it("charges the deficit as the single bare line naming the order", () => {
    const request = barionAdditionalPaymentStartRequest(order, 5500, options);

    expect(request.total).toBe(5500);
    expect(request.items).toHaveLength(1);
    expect(request.items[0]?.name).toContain("Kiegészítő fizetés");
    expect(request.items[0]?.name).toContain("ABCD1234");
    expect(request.items[0]?.total).toBe(5500);
    expect(request.items[0]?.description).toContain("ABCD1234");
    expect(request.items[0]?.description?.length).toBeGreaterThan(0);
  });

  it("words the line in the order's language", () => {
    const english = barionAdditionalPaymentStartRequest(
      { ...order, languageCode: "en" },
      5500,
      options
    );

    expect(english.items[0]?.name).toContain("Additional payment");

    const slovak = barionAdditionalPaymentStartRequest(
      { ...order, languageCode: "sk" },
      5500,
      options
    );

    expect(slovak.items[0]?.name).toContain("Doplatok");
  });
});

describe("barionStartRequest", () => {
  const options = {
    orderCode: "ABCD1234",
    attempt: 1,
    payeeEmail: "bolt@babasarok.test",
    redirectUrl: "https://babasarok.net/payment/confirmation?orderCode=ABCD1234",
    callbackUrl: "https://api.babasarok.net/payments/barion/callback",
    brandName: "Babasarok",
  };

  const order = {
    code: "ABCD1234",
    currencyCode: "HUF",
    languageCode: "hu",
    totalWithTax: 26_500,
    shippingWithTax: 1500,
    lines: [
      { name: "Párna", description: "Anyag: pamut", quantity: 2, proratedLinePriceWithTax: 25_000 },
    ],
    customer: {
      emailAddress: "vevo@example.com",
      fullName: "Kovács Béla",
      phoneNumber: "+36301234567",
    },
    shippingAddress: {
      fullName: "Kovács Béla",
      countryCode: "HU",
      city: "Telkibánya",
      street: "Fő u.",
      street2: "1.",
      zipCode: "3894",
    },
  };

  it("builds the Immediate full-prepay request with honest itemized totals", () => {
    const request = barionStartRequest(order, options);

    expect(request.total).toBe(26_500);
    expect(request.currencyCode).toBe("HUF");
    expect(request.locale).toBe("hu-HU");
    expect(request.payeeEmail).toBe("bolt@babasarok.test");

    const itemSum = request.items.reduce((sum, item) => sum + item.total, 0);

    expect(itemSum).toBe(request.total);
    expect(request.items).toEqual([
      {
        name: "Párna",
        description: "Anyag: pamut",
        quantity: 2,
        unit: "db",
        unitPrice: 12_500,
        total: 25_000,
      },
      {
        name: "Szállítás",
        description: "Kiszállítás a megrendeléshez",
        quantity: 1,
        unit: "db",
        unitPrice: 1500,
        total: 1500,
      },
    ]);
    expect(request.callbackUrl).toBe(options.callbackUrl);
  });

  it("falls back to a non-empty item name when the variant name is missing", () => {
    const request = barionStartRequest(
      {
        ...order,
        lines: [{ name: "  ", description: null, quantity: 1, proratedLinePriceWithTax: 25_000 }],
      },
      options
    );

    expect(request.items[0]?.name).toBe("Termék");
  });

  it("describes a ready-made line without configuration by the order reference — the gateway rejects items without a description", () => {
    const readyMade = {
      ...order,
      lines: [{ name: "Kendő", description: null, quantity: 1, proratedLinePriceWithTax: 25_000 }],
    };

    expect(barionStartRequest(readyMade, options).items[0]?.description).toBe(
      `A(z) #${order.code} rendelés tétele`
    );
    expect(
      barionStartRequest({ ...readyMade, languageCode: "en" }, options).items[0]?.description
    ).toBe(`Item of order #${order.code}`);
  });

  it("names the shipping line in the order's language", () => {
    const english = barionStartRequest({ ...order, languageCode: "en" }, options);

    expect(english.items.at(-1)).toMatchObject({
      name: "Shipping",
      description: "Delivery of your order",
      unit: "pcs",
    });

    const hungarian = barionStartRequest(order, options);

    expect(hungarian.items.at(-1)).toMatchObject({
      name: "Szállítás",
      description: "Kiszállítás a megrendeléshez",
    });
  });

  it("omits the shipping item when delivery is free", () => {
    const request = barionStartRequest(
      { ...order, totalWithTax: 25_000, shippingWithTax: 0 },
      options
    );

    expect(request.items.map((item) => item.name)).toEqual(["Párna"]);
    expect(request.total).toBe(25_000);
    expect(request.items.reduce((sum, item) => sum + item.total, 0)).toBe(25_000);
  });

  it("converts EUR line, shipping, and order totals from cents", () => {
    const request = barionStartRequest(
      {
        ...order,
        currencyCode: "EUR",
        totalWithTax: 2499,
        shippingWithTax: 500,
        lines: [{ ...order.lines[0], quantity: 1, proratedLinePriceWithTax: 1999 }],
      },
      options
    );

    expect(request.total).toBe(24.99);
    expect(request.items).toMatchObject([
      { unitPrice: 19.99, total: 19.99 },
      { unitPrice: 5, total: 5 },
    ]);
  });

  it("rounds an EUR quantity-split unit price in cents", () => {
    const request = barionStartRequest(
      {
        ...order,
        currencyCode: "EUR",
        totalWithTax: 1999,
        shippingWithTax: 0,
        lines: [{ ...order.lines[0], quantity: 3, proratedLinePriceWithTax: 1999 }],
      },
      options
    );

    expect(request.items).toMatchObject([{ unitPrice: 6.66, total: 19.99 }]);
    expect(request.total).toBe(19.99);
  });

  it("converts an EUR deposit from cents to the single gateway line", () => {
    const request = barionDepositStartRequest({ ...order, currencyCode: "EUR" }, 1999, options);

    expect(request.total).toBe(19.99);
    expect(request.items).toMatchObject([{ unitPrice: 19.99, total: 19.99 }]);
  });

  it("feeds the 3DS payer hints from the checkout's collected fields", () => {
    const request = barionStartRequest(order, options);
    expect(request.payer).toEqual({
      emailAddress: "vevo@example.com",
      fullName: "Kovács Béla",
      phone: "36301234567",
      shippingAddress: order.shippingAddress,
    });
  });

  it("sends no payer when the order has no customer", () => {
    const request = barionStartRequest(
      { ...order, customer: null, shippingAddress: null },
      options
    );

    expect(request.payer).toBeNull();
  });
});

describe("barionPhoneNumber", () => {
  it("normalises to Barion's 36701231234 shape", () => {
    expect(barionPhoneNumber("+36301234567")).toBe("36301234567");
    expect(barionPhoneNumber("06301234567")).toBe("36301234567");
    expect(barionPhoneNumber("36 30 123 4567")).toBe("36301234567");
    expect(barionPhoneNumber("0036301234567")).toBe("36301234567");
    expect(barionPhoneNumber("+13051234567")).toBe("13051234567");
  });

  it("loses nothing it cannot normalise", () => {
    expect(barionPhoneNumber("hívj fel")).toBeUndefined();
    expect(barionPhoneNumber("")).toBeUndefined();
  });
});

describe("barionLocale", () => {
  it("maps the order language to Barion's accepted locales", () => {
    expect(barionLocale("hu")).toBe("hu-HU");
    expect(barionLocale("en")).toBe("en-US");
    expect(barionLocale("sk")).toBe("sk-SK");
    expect(barionLocale("de")).toBe("en-US");
  });

  it("words the gateway's own lines in Slovak for a Slovak order", () => {
    expect(depositItemName("ABC123", "sk", "Bellacot")).toBe(
      "Záloha — Bellacot objednávka #ABC123"
    );
  });
});
