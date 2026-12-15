import { describe, expect, it } from "vitest";
import type { PickupPointSnapshot } from "../gls/gls-pickup-point";
import {
  addressLines,
  billingView,
  depositView,
  emailPaymentPath,
  formatMoney,
  orderEmailView,
  discountSummary,
  type EmailViewAddress,
  type EmailViewLine,
  type EmailViewOrder,
  type NativeLineContent,
} from "./order-email-view";

const money = { currencyCode: "HUF" };

const delivery: EmailViewAddress = {
  fullName: "Kovács Béla",
  company: null,
  streetLine1: "Rózsa utca",
  streetLine2: "12.",
  postalCode: "3900",
  city: "Szerencs",
};

/** What Vendure holds for an address that was never set. */
const unset: EmailViewAddress = {
  fullName: null,
  company: null,
  streetLine1: null,
  streetLine2: null,
  postalCode: null,
  city: null,
};

const setDiscount = {
  adjustmentSource: "PROMOTION:1",
  type: "PROMOTION",
  description: "Szett kedvezmény",
  amountWithTax: -1500,
};

function couponShare(amountWithTax: number): EmailViewLine["discounts"][number] {
  return {
    adjustmentSource: "PROMOTION:7",
    type: "DISTRIBUTED_ORDER_PROMOTION",
    description: "Kosár emlékeztető",
    amountWithTax,
  };
}

function line(overrides: Partial<EmailViewLine> = {}): EmailViewLine {
  return { quantity: 2, discounts: [], ...overrides };
}

function order(overrides: Partial<EmailViewOrder> = {}): EmailViewOrder {
  return {
    currencyCode: "HUF",
    totalWithTax: 20_500,
    lines: [line({ discounts: [setDiscount] }), line({ discounts: [setDiscount] })],
    shippingLines: [
      {
        shippingMethod: { name: "GLS házhozszállítás" },
        priceWithTax: 2500,
        discountedPriceWithTax: 2500,
      },
    ],
    shippingAddress: delivery,
    billingAddress: unset,
    customFields: { taxNumber: null },
    promotions: [],
    ...overrides,
  };
}

const content: NativeLineContent[] = [
  {
    title: "Párna",
    stocked: false,
    details: [{ label: "Méret", value: "Nagy", depth: 0 }],
    productionDays: 21,
  },
  {
    title: "Takaró",
    stocked: false,
    details: [{ label: "Felirat", value: "Bence", depth: 1 }],
    productionDays: 21,
  },
];

const ADMIN_URL = "https://admin.babasarok.test/dashboard";

function adminVariantUrl(variantId: string): string {
  return `${ADMIN_URL}/product-variants/${variantId}`;
}

describe("formatMoney", () => {
  it("keeps the existing Hungarian HUF output", () => {
    expect(formatMoney(52_700, money, "hu")).toBe("52 700 Ft");
  });
});

describe("orderEmailView", () => {
  it("builds products and total from the order's lines, not a client payload", () => {
    const view = orderEmailView(order(), content, money, "hu");

    expect(view.products.map((product) => [product.number, product.title])).toEqual([
      [1, "Párna"],
      [2, "Takaró"],
    ]);
    expect(view.products[1].details).toEqual([
      { label: "Felirat", value: "Bence", depth: 1, paddingLeft: 28, indent: 14 },
    ]);
    expect(view.total).toBe(formatMoney(20_500, money, "hu"));
    expect(view.deliveryName).toBe("GLS házhozszállítás");
    expect(view.deliveryPrice).toBe(formatMoney(2500, money, "hu"));
    expect(view.deliveryAddress).toEqual(["Rózsa utca 12.", "3900 Szerencs"]);
    expect(view.billing).toEqual({ sameAsDelivery: true, lines: [], taxNumber: "" });
  });

  it("formats the order total in its currency's minor units", () => {
    const eurMoney = { currencyCode: "EUR" };
    const view = orderEmailView(
      order({ currencyCode: "EUR", totalWithTax: 1999 }),
      content,
      eurMoney,
      "en"
    );

    expect(view.total).toBe("€19.99");
  });

  it("leads the product list with the ready-made lines, renumbering the list", () => {
    const view = orderEmailView(
      order({ lines: [line(), line(), line()] }),
      [
        { title: "Párna", stocked: false, details: [], productionDays: 21 },
        { title: "Takaró", stocked: false, details: [], productionDays: 21 },
        { title: "Babafészek", stocked: true, details: [], productionDays: 7, variantId: null },
      ],
      money,
      "hu"
    );

    expect(
      view.products.map((product) => [product.number, product.title, product.stocked])
    ).toEqual([
      [1, "Babafészek", true],
      [2, "Párna", false],
      [3, "Takaró", false],
    ]);
    expect(view.madeToOrder).toBe(true);
  });

  it("names the production time only when a made-to-order line is present", () => {
    const readyMadeOnly = orderEmailView(
      order({ lines: [line()] }),
      [{ title: "Babafészek", stocked: true, details: [], productionDays: 7, variantId: null }],
      money,
      "hu"
    );

    expect(readyMadeOnly.madeToOrder).toBe(false);

    const madeToOrderOnly = orderEmailView(order(), content, money, "hu");

    expect(madeToOrderOnly.madeToOrder).toBe(true);
  });

  it("words the longest line's production time in the email's language", () => {
    const mixed = orderEmailView(
      order({ lines: [line(), line()] }),
      [
        { title: "Babafészek", stocked: true, details: [], productionDays: 7, variantId: null },
        { title: "Párna", stocked: false, details: [], productionDays: 21 },
      ],
      money,
      "hu"
    );

    expect(mixed.productionTime).toBe("3 hét");

    const overridden = orderEmailView(
      order({ lines: [line()] }),
      [{ title: "Párna", stocked: false, details: [], productionDays: 3 }],
      money,
      "hu"
    );

    expect(overridden.productionTime).toBe("3 nap");

    const english = orderEmailView(
      order({ lines: [line()] }),
      [{ title: "Párna", stocked: false, details: [], productionDays: 7 }],
      money,
      "en"
    );

    expect(english.productionTime).toBe("1 week");
  });

  it("shows a promotion-zeroed charged delivery as free", () => {
    const view = orderEmailView(
      order({
        shippingLines: [
          { shippingMethod: { name: "GLS" }, priceWithTax: 2500, discountedPriceWithTax: 0 },
        ],
      }),
      content,
      money,
      "hu"
    );

    expect(view.deliveryPrice).toBe("ingyenes");
  });

  it("charges nothing for a delivery that was never priced", () => {
    const view = orderEmailView(
      order({
        shippingLines: [
          { shippingMethod: { name: "Személyes" }, priceWithTax: 0, discountedPriceWithTax: 0 },
        ],
      }),
      content,
      money,
      "hu"
    );

    expect(view.deliveryPrice).toBe(formatMoney(0, money, "hu"));
  });

  it("renders the delivery price per language", () => {
    const view = orderEmailView(
      order({
        shippingLines: [
          { shippingMethod: { name: "GLS" }, priceWithTax: 2500, discountedPriceWithTax: 0 },
        ],
      }),
      content,
      money,
      "en"
    );

    expect(view.deliveryPrice).toBe("free");
  });

  it("renders the pickup point in deliveryAddress without treating it as billing sameAsDelivery", () => {
    const pickupPoint: PickupPointSnapshot = {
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

    const view = orderEmailView(
      order({
        shippingLines: [
          {
            shippingMethod: {
              name: "GLS CsomagPont / CsomagAutomata",
              customFields: { requiresPickupPoint: true },
            },
            priceWithTax: 2500,
            discountedPriceWithTax: 2500,
          },
        ],
        shippingAddress: unset,
        billingAddress: {
          fullName: "Kovács Béla",
          company: null,
          streetLine1: "Fő u.",
          streetLine2: "1.",
          postalCode: "3894",
          city: "Telkibánya",
        },
        customFields: { taxNumber: null, pickupPoint },
      }),
      content,
      money,
      "hu"
    );

    expect(view.deliveryAddress).toEqual(["SPAR", "Váci utca 10", "1052 Budapest"]);
    expect(view.billing).toEqual({
      sameAsDelivery: false,
      lines: ["Kovács Béla", "Fő u. 1.", "3894 Telkibánya"],
      taxNumber: "",
    });

    const withoutBilling = orderEmailView(
      order({
        shippingLines: [
          {
            shippingMethod: {
              name: "GLS CsomagPont / CsomagAutomata",
              customFields: { requiresPickupPoint: true },
            },
            priceWithTax: 2500,
            discountedPriceWithTax: 2500,
          },
        ],
        shippingAddress: unset,
        billingAddress: unset,
        customFields: { taxNumber: null, pickupPoint },
      }),
      content,
      money,
      "hu"
    );

    expect(withoutBilling.deliveryAddress).toEqual(["SPAR", "Váci utca 10", "1052 Budapest"]);
    expect(withoutBilling.billing).toBeUndefined();
  });

  it("ignores a stale pickupPoint on a home-delivery order", () => {
    const view = orderEmailView(
      order({
        shippingLines: [
          {
            shippingMethod: {
              name: "GLS házhozszállítás",
              customFields: { requiresPickupPoint: false },
            },
            priceWithTax: 2500,
            discountedPriceWithTax: 2500,
          },
        ],
        customFields: {
          taxNumber: null,
          pickupPoint: {
            id: "1052-NOGROUPGRP01",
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
      content,
      money,
      "hu"
    );

    expect(view.deliveryAddress).toEqual(["Rózsa utca 12.", "3900 Szerencs"]);
  });
});

describe("addressLines", () => {
  it("puts the house number after the street and the postcode before the city", () => {
    expect(addressLines(delivery)).toEqual(["Rózsa utca 12.", "3900 Szerencs"]);
  });

  it("is empty for an address that was never set", () => {
    expect(addressLines(unset)).toEqual([]);
    expect(addressLines({ ...unset, fullName: "Kovács Béla" })).toEqual([]);
  });
});

describe("billingView", () => {
  it("bills the delivery address with its company when the buyer gave no billing address", () => {
    expect(
      billingView(
        order({
          shippingAddress: { ...delivery, company: "Minta Kft." },
          customFields: { taxNumber: "12345678-2-42" },
        })
      )
    ).toEqual({ sameAsDelivery: true, lines: ["Minta Kft."], taxNumber: "12345678-2-42" });
  });

  it("lists the buyer's own billing address with its name and company", () => {
    expect(
      billingView(
        order({
          billingAddress: {
            fullName: "Minta Pénzügy",
            company: "Minta Kft.",
            streetLine1: "Fő u.",
            streetLine2: "1.",
            postalCode: "3894",
            city: "Telkibánya",
          },
          customFields: { taxNumber: "12345678-2-42" },
        })
      )
    ).toEqual({
      sameAsDelivery: false,
      lines: ["Minta Pénzügy", "Minta Kft.", "Fő u. 1.", "3894 Telkibánya"],
      taxNumber: "12345678-2-42",
    });
  });

  it("is undefined when the order holds no billing detail", () => {
    expect(billingView(order({ shippingAddress: unset }))).toBeUndefined();
  });
});

describe("discountSummary", () => {
  const numbered = (
    lines: readonly EmailViewLine[]
  ): Array<{
    line: EmailViewLine;
    number: number;
  }> => lines.map((line, index) => ({ line, number: index + 1 }));
  const promotions = [
    { id: 1, couponCode: null },
    { id: 7, couponCode: "KOSAR-7F3K" },
  ];

  it("names the products each set discount covers", () => {
    expect(discountSummary(numbered(order().lines), promotions, money, "hu")).toBe(
      `Szett kedvezmény: ${formatMoney(-3000, money, "hu")} (1. termék, 2. termék)`
    );
  });

  it("keeps each discount's number attached to its line", () => {
    expect(discountSummary(numbered(order().lines).toReversed(), promotions, money, "hu")).toBe(
      `Szett kedvezmény: ${formatMoney(-3000, money, "hu")} (2. termék, 1. termék)`
    );
  });

  it("is empty without discounts", () => {
    expect(discountSummary(numbered([line()]), promotions, money, "hu")).toBe("");
  });

  it("names the products in the request language", () => {
    expect(discountSummary(numbered(order().lines), promotions, money, "en")).toBe(
      `Szett kedvezmény: ${formatMoney(-3000, money, "en")} (product 1, product 2)`
    );
  });

  it("totals a coupon over the whole order and names its code, not the products", () => {
    const lines = [
      line({ discounts: [setDiscount, couponShare(-850)] }),
      line({ discounts: [setDiscount, couponShare(-850)] }),
      line({ discounts: [couponShare(-300)] }),
    ];

    expect(discountSummary(numbered(lines), promotions, money, "hu")).toBe(
      [
        `Szett kedvezmény: ${formatMoney(-3000, money, "hu")} (1. termék, 2. termék)`,
        `Kosár emlékeztető (KOSAR-7F3K): ${formatMoney(-2000, money, "hu")}`,
      ].join("\n")
    );
  });

  it("names an order discount without a code by its name alone", () => {
    const lines = [line({ discounts: [couponShare(-500)] })];

    expect(discountSummary(numbered(lines), [{ id: 7, couponCode: null }], money, "hu")).toBe(
      `Kosár emlékeztető: ${formatMoney(-500, money, "hu")}`
    );
  });

  it("includes the coupon code on item-level coupon discounts too", () => {
    const itemCoupon = {
      adjustmentSource: "PROMOTION:9",
      type: "PROMOTION",
      description: "Termék kupon",
      amountWithTax: -1000,
    };
    const lines = [line({ discounts: [itemCoupon] })];

    expect(discountSummary(numbered(lines), [{ id: 9, couponCode: "ITEM10" }], money, "hu")).toBe(
      `Termék kupon (ITEM10): ${formatMoney(-1000, money, "hu")} (1. termék)`
    );
  });
});

describe("depositView", () => {
  it("formats the deposit of a COD order (the remainder goes to the courier)", () => {
    const order = {
      totalWithTax: 20_000,
      shippingLines: [{ shippingMethod: { customFields: { deposit: 6000 } } }],
    };

    expect(depositView(order, money, "hu")).toBe(formatMoney(6000, money, "hu"));
  });

  it("is undefined for a full-prepay order", () => {
    const order = {
      totalWithTax: 20_000,
      shippingLines: [{ shippingMethod: { customFields: { deposit: 0 } } }],
    };

    expect(depositView(order, money, "hu")).toBeUndefined();
  });

  it("is undefined when the deposit covers the whole order — the prepay wording fits", () => {
    const order = {
      totalWithTax: 5000,
      shippingLines: [{ shippingMethod: { customFields: { deposit: 6000 } } }],
    };

    expect(depositView(order, money, "hu")).toBeUndefined();
  });

  it("formats in the email's language", () => {
    const order = {
      totalWithTax: 20_000,
      shippingLines: [{ shippingMethod: { customFields: { deposit: 6000 } } }],
    };

    expect(depositView(order, money, "en")).toBe(formatMoney(6000, money, "en"));
  });
});

describe("emailPaymentPath", () => {
  it("follows the saved payment choice", () => {
    expect(emailPaymentPath("barion")).toBe("barion");
    expect(emailPaymentPath("bank-transfer")).toBe("bank-transfer");
  });

  it("falls back to the neutral wording without a known choice", () => {
    expect(emailPaymentPath(null)).toBeUndefined();
    expect(emailPaymentPath()).toBeUndefined();
    expect(emailPaymentPath("cash")).toBeUndefined();
  });
});

describe("orderEmailView admin variant links", () => {
  const mixedContent: NativeLineContent[] = [
    {
      title: "Babafészek S",
      stocked: true,
      details: [{ label: "Méret", value: "S", depth: 0 }],
      productionDays: 7,
      variantId: "42",
    },
    {
      title: "Babafészek (törölt változat)",
      stocked: true,
      details: [],
      productionDays: 7,
      variantId: null,
    },
    { title: "Párna", stocked: false, details: [], productionDays: 21 },
  ];

  it("links each ready-made line to its variant on the dashboard", () => {
    const view = orderEmailView(
      order({ lines: [line(), line(), line()] }),
      mixedContent,
      money,
      "hu",
      adminVariantUrl
    );

    expect(view.products.map((product) => product.adminVariantUrl)).toEqual([
      `${ADMIN_URL}/product-variants/42`,
      undefined,
      undefined,
    ]);
  });

  it("links nothing for a ready-made line whose variant no longer resolves", () => {
    const view = orderEmailView(
      order({ lines: [line()] }),
      [mixedContent[1]],
      money,
      "hu",
      adminVariantUrl
    );

    expect(view.products[0].adminVariantUrl).toBeUndefined();
  });

  it("links nothing without the dashboard base", () => {
    const view = orderEmailView(order({ lines: [line()] }), [mixedContent[0]], money, "hu");

    expect(view.products[0].adminVariantUrl).toBeUndefined();
  });
});
