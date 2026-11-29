import { describe, expect, it } from "vitest";
import {
  COD_FIZMOD,
  INVOICE_PREFIX,
  deadlineIn,
  depositLine,
  fizmodForMethod,
  invoiceBuyer,
  isoDate,
  orderInvoiceLines,
  settledDocumentKind,
  vatPercentOf,
  type OrderBuyerSlice,
  type OrderLineSlice,
} from "./invoice-request";

const LINES: OrderLineSlice[] = [
  { name: "Szalag", quantity: 2, gross: 6000, vatPercent: 27 },
  { name: "Párna", quantity: 1, gross: 5000, vatPercent: 27 },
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

describe("vatPercentOf", () => {
  it("sums the TaxLine rates and keeps a missing list at 0", () => {
    expect(vatPercentOf([{ taxRate: 27 }])).toBe(27);
    expect(vatPercentOf([])).toBe(0);
    expect(vatPercentOf()).toBe(0);
  });
});

describe("depositLine", () => {
  it("is one 27% line carrying the deposit alone", () => {
    expect(depositLine("ABC123", 6000)).toEqual({
      name: "Előleg — Babasarok rendelés #ABC123",
      quantity: 1,
      gross: 6000,
      vatPercent: 27,
    });
  });
});

describe("orderInvoiceLines", () => {
  it("carries the product lines and the shipping line when shipping is charged", () => {
    const lines = orderInvoiceLines(LINES, { gross: 2500, vatPercent: 27 });

    expect(lines).toHaveLength(3);
    expect(lines.at(-1)).toEqual({ name: "Szállítás", quantity: 1, gross: 2500, vatPercent: 27 });
  });

  it("omits the shipping line when nothing is charged for shipping", () => {
    expect(orderInvoiceLines(LINES)).toHaveLength(2);
    expect(orderInvoiceLines(LINES, { gross: 0, vatPercent: 27 })).toHaveLength(2);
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

describe("constants", () => {
  it("keeps the prefix and the COD payment-method line in one place", () => {
    expect(INVOICE_PREFIX).toBe("BAB");
    expect(COD_FIZMOD).toBe("Utánvét");
  });
});
