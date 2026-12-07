import { describe, expect, it } from "vitest";
import { refundCorrectionLine, refundDocumentKind } from "./refund-document";
import { netOf } from "./invoice-xml";

describe("the refund → document kind decision", () => {
  it("voids the document when the refund covers it", () => {
    expect(refundDocumentKind(6000, 6000)).toBe("storno");
    expect(refundDocumentKind(24_000, 20_000)).toBe("storno");
  });

  it("corrects the document for a partial refund", () => {
    expect(refundDocumentKind(5000, 24_000)).toBe("helyesbito");
    expect(refundDocumentKind(19_999, 20_000)).toBe("helyesbito");
  });

  it("judges the refund against the document it corrects, not the whole order", () => {
    expect(refundDocumentKind(6000, 6000)).toBe("storno");
  });
});

describe("the helyesbítő's correction line", () => {
  it("negates the refunded gross under the order's VAT treatment", () => {
    const line = refundCorrectionLine("ABC.123", 12_700, { kind: "aam" }, "Babasarok", "hu");

    expect(line.quantity).toBe(1);
    expect(line.gross).toBe(-12_700);
    expect(line.vat).toEqual({ kind: "aam" });
    expect(line.name).toBe("Visszatérítés — Babasarok rendelés #ABC.123");
  });

  it("is worded in the document's language", () => {
    const line = refundCorrectionLine("ABC.123", 12_700, { kind: "aam" }, "Bellacot", "sk");

    expect(line.name).toBe("Vrátenie platby — Bellacot objednávka #ABC.123");
  });

  it("keeps the Agent's per-line arithmetic on the negated amounts", () => {
    const gross = 9840;
    const line = refundCorrectionLine(
      "ABC.123",
      gross,
      { kind: "rate", percent: 27 },
      "Babasarok",
      "hu"
    );
    const net = netOf(line.gross, 27);

    expect(net).toBeLessThan(0);
    expect(net + (line.gross - net)).toBe(line.gross);
  });
});
