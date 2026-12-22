import { describe, expect, it } from "vitest";
import {
  refundCorrectionLine,
  refundCorrectionLines,
  refundDocumentKind,
  type RefundCorrectionInput,
} from "./refund-document";

const AAM = { kind: "aam" } as const;
const RATE_27 = { kind: "rate", percent: 27 } as const;

function input(overrides: Partial<RefundCorrectionInput> = {}): RefundCorrectionInput {
  return {
    orderCode: "ABC.123",
    brandName: "Babasarok",
    language: "hu",
    genericVat: AAM,
    shippingVat: RATE_27,
    total: 6000,
    shipping: 0,
    items: [],
    modification: undefined,
    genericOnly: false,
    ...overrides,
  };
}

describe("the refund → document kind decision", () => {
  it("voids the document when the refund covers it", () => {
    expect(refundDocumentKind(6000, 6000)).toBe("storno");
    expect(refundDocumentKind(24_000, 20_000)).toBe("storno");
  });

  it("corrects the document for a partial refund", () => {
    expect(refundDocumentKind(5000, 24_000)).toBe("helyesbito");
    expect(refundDocumentKind(19_999, 20_000)).toBe("helyesbito");
  });
});

describe("the generic helyesbítő correction line", () => {
  it("negates the refunded gross under the order's VAT treatment", () => {
    const line = refundCorrectionLine("ABC.123", 12_700, AAM, "Babasarok", "hu");

    expect(line.quantity).toBe(1);
    expect(line.gross).toBe(-12_700);
    expect(line.vat).toEqual({ kind: "aam" });
    expect(line.name).toBe("Visszatérítés — Babasarok rendelés #ABC.123");
  });

  it("is worded in the document's language", () => {
    const line = refundCorrectionLine("ABC.123", 12_700, AAM, "Bellacot", "sk");

    expect(line.name).toBe("Vrátenie platby — Bellacot objednávka #ABC.123");
  });
});

describe("itemized helyesbítő correction lines", () => {
  it("negates each refunded product line with its own name and VAT treatment", () => {
    const lines = refundCorrectionLines(
      input({
        total: 9000,
        items: [
          { name: "Párna", quantity: 1, gross: 5000, vat: AAM },
          { name: "Takaró", quantity: 2, gross: 4000, vat: RATE_27 },
        ],
      })
    );

    expect(lines).toEqual([
      { name: "Párna", quantity: 1, gross: -5000, vat: AAM },
      { name: "Takaró", quantity: 2, gross: -4000, vat: RATE_27 },
    ]);
  });

  it("skips product lines with a zero gross", () => {
    const lines = refundCorrectionLines(
      input({
        total: 5000,
        items: [
          { name: "Ingyenes", quantity: 1, gross: 0, vat: AAM },
          { name: "Párna", quantity: 1, gross: 5000, vat: AAM },
        ],
      })
    );

    expect(lines).toEqual([{ name: "Párna", quantity: 1, gross: -5000, vat: AAM }]);
  });

  it("issues one negative shipping line for a shipping-only refund", () => {
    const lines = refundCorrectionLines(input({ total: 2500, shipping: 2500 }));

    expect(lines).toEqual([{ name: "Szállítás", quantity: 1, gross: -2500, vat: RATE_27 }]);
  });

  it("issues product lines plus a negative shipping line", () => {
    const lines = refundCorrectionLines(
      input({
        total: 7500,
        shipping: 2500,
        items: [{ name: "Párna", quantity: 1, gross: 5000, vat: AAM }],
      })
    );

    expect(lines).toEqual([
      { name: "Párna", quantity: 1, gross: -5000, vat: AAM },
      { name: "Szállítás", quantity: 1, gross: -2500, vat: RATE_27 },
    ]);
  });

  it("adds a generic negative line for the remainder below the refund total", () => {
    const lines = refundCorrectionLines(
      input({
        total: 6000,
        items: [{ name: "Párna", quantity: 1, gross: 5000, vat: AAM }],
      })
    );

    expect(lines).toEqual([
      { name: "Párna", quantity: 1, gross: -5000, vat: AAM },
      {
        name: "Visszatérítés — Babasarok rendelés #ABC.123",
        quantity: 1,
        gross: -1000,
        vat: AAM,
      },
    ]);
  });

  it("emits one generic negative line for an amount-only refund", () => {
    const lines = refundCorrectionLines(input({ total: 5000 }));

    expect(lines).toEqual([
      {
        name: "Visszatérítés — Babasarok rendelés #ABC.123",
        quantity: 1,
        gross: -5000,
        vat: AAM,
      },
    ]);
  });

  it("keeps the generic line when correcting an előlegszámla", () => {
    const lines = refundCorrectionLines(
      input({
        total: 5000,
        shipping: 2500,
        items: [{ name: "Párna", quantity: 1, gross: 5000, vat: AAM }],
        genericOnly: true,
      })
    );

    expect(lines).toEqual([
      {
        name: "Visszatérítés — Babasarok rendelés #ABC.123",
        quantity: 1,
        gross: -5000,
        vat: AAM,
      },
    ]);
  });

  it("falls back to the generic line when multiple product lines overshoot the refund total", () => {
    const lines = refundCorrectionLines(
      input({
        total: 5000,
        items: [
          { name: "Párna", quantity: 1, gross: 4000, vat: AAM },
          { name: "Takaró", quantity: 1, gross: 3000, vat: AAM },
        ],
        modification: { priceChange: -5000, reductionsOnly: true },
      })
    );

    expect(lines).toEqual([
      {
        name: "Visszatérítés — Babasarok rendelés #ABC.123",
        quantity: 1,
        gross: -5000,
        vat: AAM,
      },
    ]);
  });

  it("rescales the single product line for a whole reductions-only modification refund", () => {
    const lines = refundCorrectionLines(
      input({
        total: 6000,
        shipping: 1000,
        items: [{ name: "Párna", quantity: 2, gross: 6000, vat: AAM }],
        modification: { priceChange: -6000, reductionsOnly: true },
      })
    );

    expect(lines).toEqual([
      { name: "Párna", quantity: 2, gross: -5000, vat: AAM },
      { name: "Szállítás", quantity: 1, gross: -1000, vat: RATE_27 },
    ]);
  });

  it.each<{ label: string; total: number; overrides: Partial<RefundCorrectionInput> }>([
    {
      label: "a manual override refund",
      total: 5000,
      overrides: { modification: undefined },
    },
    {
      label: "a split modification refund",
      total: 4000,
      overrides: {
        total: 4000,
        modification: { priceChange: -6000, reductionsOnly: true },
      },
    },
    {
      label: "a modification with positive deltas or surcharges",
      total: 5000,
      overrides: {
        modification: { priceChange: -5000, reductionsOnly: false },
      },
    },
    {
      label: "a non-positive remaining item amount",
      total: 4000,
      overrides: {
        total: 4000,
        shipping: 5000,
        modification: { priceChange: -4000, reductionsOnly: true },
      },
    },
  ])("falls back to the generic line for $label overshoot", ({ total, overrides }) => {
    const lines = refundCorrectionLines(
      input({
        total: 5000,
        items: [{ name: "Párna", quantity: 1, gross: 6000, vat: AAM }],
        modification: { priceChange: -5000, reductionsOnly: true },
        ...overrides,
      })
    );

    expect(lines).toEqual([
      {
        name: "Visszatérítés — Babasarok rendelés #ABC.123",
        quantity: 1,
        gross: -total,
        vat: AAM,
      },
    ]);
  });
});
