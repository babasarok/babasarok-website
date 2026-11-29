/**
 * The refund → document mapping (ADR 0021 §7): a settled Refund corrects the
 * settlement document the refunded money rode in on. Full (the refund covers
 * the document) → stornó; partial → helyesbítő számla with a single negative
 * line at the shop's 27% HU rate. The Agent does no arithmetic — the same
 * per-line validation (nettó egysegár × mennyiség = nettó érték, nettó + áfa
 * = bruttó) holds for the negated amounts.
 */
import { DEPOSIT_VAT_PERCENT } from "./invoice-request";
import type { InvoiceLine } from "./invoice-xml";

export type RefundDocumentKind = "storno" | "helyesbito";

/** The refund covers the document in full iff its amount reaches the document's own. */
export function refundDocumentKind(
  refundTotal: number,
  documentAmount: number
): RefundDocumentKind {
  return refundTotal >= documentAmount ? "storno" : "helyesbito";
}

export function refundLineName(orderCode: string): string {
  return `Visszatérítés — Babasarok rendelés #${orderCode}`;
}

/** The helyesbítő's one line: the refunded gross, negated. */
export function refundCorrectionLine(orderCode: string, gross: number): InvoiceLine {
  return {
    name: refundLineName(orderCode),
    quantity: 1,
    gross: -gross,
    vatPercent: DEPOSIT_VAT_PERCENT,
  };
}
