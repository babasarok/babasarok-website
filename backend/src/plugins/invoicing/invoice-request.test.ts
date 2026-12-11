import { describe, expect, it } from "vitest";
import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import {
  buyerAddress,
  deadlineIn,
  depositLine,
  fizmodForMethod,
  invoiceBuyer,
  isInvoiceSkipped,
  isoDate,
  modifiedInLastModifyingSession,
  orderInvoiceLines,
  settledDocumentKind,
  vatPercentOf,
  withdrawsDijbekero,
  type OrderBuyerSlice,
  type OrderLineSlice,
} from "./invoice-request";
import type { InvoiceVat } from "../tax/vat-mode";

const AAM: InvoiceVat = { kind: "aam" };

const LINES: OrderLineSlice[] = [
  { name: "Szalag", quantity: 2, gross: 6000, vat: AAM },
  { name: "Párna", quantity: 1, gross: 5000, vat: AAM },
];

const BUYER: OrderBuyerSlice = {
  company: null,
  fullName: "Kovács Béla",
  streetLine1: "Fő u.",
  streetLine2: "1.",
  postalCode: "3894",
  city: "Telkibánya",
  countryCode: "HU",
  customerFirstName: "Béla",
  customerLastName: "Kovács",
  customerEmailAddress: "vevo@example.com",
};

describe("fizmodForMethod", () => {
  it("maps the known method codes to the document's payment-method line", () => {
    expect(fizmodForMethod("barion")).toBe("Bankkártya");
    expect(fizmodForMethod("bank-transfer")).toBe("Átutalás");
  });

  it("refuses an unknown method instead of inventing a NAV value", () => {
    expect(fizmodForMethod("cod-mystery")).toBeUndefined();
  });
});

describe("isInvoiceSkipped", () => {
  it("is true only when metadata.skipInvoice is strictly true", () => {
    expect(isInvoiceSkipped({ metadata: { skipInvoice: true } })).toBe(true);
    expect(isInvoiceSkipped({ metadata: { skipInvoice: false } })).toBe(false);
    expect(isInvoiceSkipped({ metadata: { skipInvoice: "true" } })).toBe(false);
    expect(isInvoiceSkipped({ metadata: {} })).toBe(false);
    expect(isInvoiceSkipped({})).toBe(false);
    expect(isInvoiceSkipped()).toBe(false);
  });
});

describe("vatPercentOf", () => {
  it("sums the TaxLine rates and leaves an absent rate for the channel fallback", () => {
    expect(vatPercentOf([{ taxRate: 27 }])).toBe(27);
    expect(vatPercentOf([])).toBeUndefined();
    expect(vatPercentOf()).toBeUndefined();
  });
});

describe("depositLine", () => {
  it("is one line carrying the deposit alone, under the order's VAT treatment", () => {
    expect(depositLine("ABC123", 6000, AAM, "Babasarok", "hu")).toEqual({
      name: "Előleg — Babasarok rendelés #ABC123",
      quantity: 1,
      gross: 6000,
      vat: AAM,
    });
  });

  it("is worded in the document's language", () => {
    expect(depositLine("ABC123", 6000, AAM, "Bellacot", "sk").name).toBe(
      "Záloha — Bellacot objednávka #ABC123"
    );
  });
});

describe("orderInvoiceLines", () => {
  it("carries the product lines and the shipping line when shipping is charged", () => {
    const lines = orderInvoiceLines(LINES, "hu", { gross: 2500, vat: AAM });

    expect(lines).toHaveLength(3);
    expect(lines.at(-1)).toEqual({ name: "Szállítás", quantity: 1, gross: 2500, vat: AAM });
  });

  it("names the shipping line in the document's language", () => {
    expect(orderInvoiceLines(LINES, "en", { gross: 2500, vat: AAM }).at(-1)?.name).toBe("Shipping");
    expect(orderInvoiceLines(LINES, "sk", { gross: 2500, vat: AAM }).at(-1)?.name).toBe("Doprava");
  });

  it("omits the shipping line when nothing is charged for shipping", () => {
    expect(orderInvoiceLines(LINES, "hu")).toHaveLength(2);
    expect(orderInvoiceLines(LINES, "hu", { gross: 0, vat: AAM })).toHaveLength(2);
  });
});

describe("invoiceBuyer", () => {
  it("prefers the company, then the address name, then the customer's name", () => {
    expect(invoiceBuyer(BUYER).name).toBe("Kovács Béla");

    const customerOnly = invoiceBuyer({ ...BUYER, fullName: null });

    expect(customerOnly.name).toBe("Kovács Béla");

    const company = invoiceBuyer({ ...BUYER, company: "Kft", fullName: "Valaki" });

    expect(company.name).toBe("Kft");
  });

  it("joins the street lines and carries zip, city, country and the buyer's email", () => {
    const buyer = invoiceBuyer(BUYER);

    expect(buyer.street).toBe("Fő u. 1.");
    expect(buyer.zip).toBe("3894");
    expect(buyer.city).toBe("Telkibánya");
    expect(buyer.countryCode).toBe("HU");
    expect(buyer.email).toBe("vevo@example.com");
  });

  it("omits the email when the customer has none", () => {
    const noEmail = invoiceBuyer({ ...BUYER, customerEmailAddress: null });

    expect("email" in noEmail).toBe(false);
  });
});

describe("buyerAddress", () => {
  const delivery = {
    fullName: "Kovács Béla",
    streetLine1: "Fő u. 1.",
    postalCode: "3894",
    city: "Telkibánya",
  };
  const billing = {
    fullName: "Kovács Anna",
    streetLine1: "Kossuth tér 2.",
    postalCode: "1055",
    city: "Budapest",
  };

  it("makes the document out to the billing address the buyer entered", () => {
    expect(buyerAddress({ billingAddress: billing, shippingAddress: delivery })).toBe(billing);
  });

  it("is a pickup order's billing address, its only address", () => {
    const pickup = { fullName: "", streetLine1: "", postalCode: "", city: "", countryCode: "HU" };

    expect(buyerAddress({ billingAddress: billing, shippingAddress: pickup })).toBe(billing);
  });

  it("falls back to the delivery address while the billing address is unset (stored empty)", () => {
    expect(buyerAddress({ billingAddress: {}, shippingAddress: delivery })).toBe(delivery);
    expect(
      buyerAddress({ billingAddress: { city: " ", countryCode: "HU" }, shippingAddress: delivery })
    ).toBe(delivery);
  });
});

describe("settledDocumentKind", () => {
  it("closes the deposit branch with a végszámla and full prepay with a számla", () => {
    expect(settledDocumentKind(true)).toBe("vegszamla");
    expect(settledDocumentKind(false)).toBe("szamla");
  });
});

describe("deadline", () => {
  it("gives the díjbekérő today plus the instrument's days", () => {
    const now = new Date("2026-11-29T10:00:00Z");

    expect(deadlineIn(8, now)).toBe("2026-12-07");
    expect(isoDate(now)).toBe("2026-11-29");
  });
});

describe("withdrawsDijbekero", () => {
  const card = { method: "barion", state: "Settled" };
  const transfer = { method: "bank-transfer", state: "Settled" };

  it("withdraws when the order is cancelled or paid without a transfer", () => {
    expect(withdrawsDijbekero("Cancelled", [])).toBe(true);
    expect(withdrawsDijbekero("PaymentSettled", [card])).toBe(true);
    expect(withdrawsDijbekero("DepositPaid", [card])).toBe(true);
  });

  it("keeps a díjbekérő a transfer paid, even when the order is cancelled later", () => {
    expect(withdrawsDijbekero("PaymentSettled", [transfer])).toBe(false);
    expect(withdrawsDijbekero("Cancelled", [transfer, card])).toBe(false);
  });

  it("ignores a declined transfer record, and every other transition", () => {
    expect(withdrawsDijbekero("Cancelled", [{ ...transfer, state: "Declined" }])).toBe(true);
    expect(withdrawsDijbekero("Shipped", [])).toBe(false);
    expect(withdrawsDijbekero("ArrangingPayment", [])).toBe(false);
  });
});

describe("modifiedInLastModifyingSession", () => {
  it("is true when an ORDER_MODIFIED entry sits after entering Modifying", () => {
    expect(
      modifiedInLastModifyingSession([
        {
          type: HistoryEntryType.ORDER_STATE_TRANSITION,
          data: { from: "Modifying", to: "ArrangingPayment" },
        },
        { type: HistoryEntryType.ORDER_MODIFIED, data: { modificationId: 5 } },
        {
          type: HistoryEntryType.ORDER_STATE_TRANSITION,
          data: { from: "ArrangingPayment", to: "Modifying" },
        },
      ])
    ).toBe(true);
  });

  it("is false when Modifying was exited without saving a modification, even if an earlier session modified the order", () => {
    expect(
      modifiedInLastModifyingSession([
        {
          type: HistoryEntryType.ORDER_STATE_TRANSITION,
          data: { from: "Modifying", to: "ArrangingPayment" },
        },
        {
          type: HistoryEntryType.ORDER_STATE_TRANSITION,
          data: { from: "ArrangingPayment", to: "Modifying" },
        },
        {
          type: HistoryEntryType.ORDER_STATE_TRANSITION,
          data: { from: "Modifying", to: "ArrangingPayment" },
        },
        { type: HistoryEntryType.ORDER_MODIFIED, data: { modificationId: 2 } },
        {
          type: HistoryEntryType.ORDER_STATE_TRANSITION,
          data: { from: "ArrangingPayment", to: "Modifying" },
        },
      ])
    ).toBe(false);
  });

  it("is false when there is no Modifying transition in history", () => {
    expect(modifiedInLastModifyingSession([])).toBe(false);
  });
});
