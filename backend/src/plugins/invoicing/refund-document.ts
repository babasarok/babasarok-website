/**
 * The refund → document mapping (ADR 0021 §7): a settled Refund corrects the
 * settlement document the refunded money rode in on. Full (the refund covers
 * the document) → stornó; partial → helyesbítő számla with negative lines for
 * the refunded items and shipping (an előlegszámla's correction stays one
 * generic negative line). Arbitrary amount refunds and any overshoot outside
 * the single-line reduction refund keep the generic negative line; a shortfall
 * adds a generic line for the remainder. The paid increase's correction is the
 * same document kind with one positive line. The Agent does no arithmetic — the
 * same per-line validation (nettó egysegár × mennyiség = nettó érték, nettó +
 * áfa = bruttó) holds for the negated amounts.
 */
import type { InvoiceVat } from "../tax/vat-mode";
import type { MessageLanguage } from "../../shared/messages";
import { INVOICE_TEXT } from "./invoice-text";
import type { OrderLineSlice } from "./invoice-request";
import type { InvoiceLine } from "./invoice-xml";

export type RefundDocumentKind = "storno" | "helyesbito";

/** The refund covers the document in full iff its amount reaches the document's own. */
export function refundDocumentKind(
  refundTotal: number,
  documentAmount: number
): RefundDocumentKind {
  return refundTotal >= documentAmount ? "storno" : "helyesbito";
}

/** The helyesbítő's one line: the refunded gross, negated. */
export function refundCorrectionLine(
  orderCode: string,
  gross: number,
  vat: InvoiceVat,
  brandName: string,
  language: MessageLanguage
): InvoiceLine {
  return {
    name: INVOICE_TEXT[language].refundLineName(orderCode, brandName),
    quantity: 1,
    gross: -gross,
    vat,
  };
}

export interface RefundCorrectionModification {
  priceChange: number;
  reductionsOnly: boolean;
}

export interface RefundCorrectionInput {
  orderCode: string;
  brandName: string;
  language: MessageLanguage;
  genericVat: InvoiceVat;
  shippingVat: InvoiceVat;
  total: number;
  shipping: number;
  items: readonly OrderLineSlice[];
  modification: RefundCorrectionModification | undefined;
  genericOnly: boolean;
}

export function refundCorrectionLines(input: RefundCorrectionInput): InvoiceLine[] {
  const genericLine = refundCorrectionLine(
    input.orderCode,
    input.total,
    input.genericVat,
    input.brandName,
    input.language
  );

  if (input.genericOnly) {
    return [genericLine];
  }

  const productLines: InvoiceLine[] = input.items
    .filter((item) => item.quantity > 0 && item.gross !== 0)
    .map((item) => ({
      name: item.name,
      quantity: item.quantity,
      gross: -item.gross,
      vat: item.vat,
    }));

  const shippingLines: InvoiceLine[] =
    input.shipping > 0
      ? [
          {
            name: INVOICE_TEXT[input.language].shippingLineName,
            quantity: 1,
            gross: -input.shipping,
            vat: input.shippingVat,
          },
        ]
      : [];

  const itemized = [...productLines, ...shippingLines];
  const itemizedTotal = itemized.reduce((sum, line) => sum - line.gross, 0);

  if (itemized.length === 0) {
    return [genericLine];
  }

  if (itemizedTotal === input.total) {
    return itemized;
  }

  if (itemizedTotal < input.total) {
    return [
      ...itemized,
      refundCorrectionLine(
        input.orderCode,
        input.total - itemizedTotal,
        input.genericVat,
        input.brandName,
        input.language
      ),
    ];
  }

  const rescaled = rescaledProductLine(input, productLines);

  if (rescaled === undefined) {
    return [genericLine];
  }

  return [rescaled, ...shippingLines];
}

function rescaledProductLine(
  input: RefundCorrectionInput,
  productLines: readonly InvoiceLine[]
): InvoiceLine | undefined {
  if (productLines.length !== 1) {
    return undefined;
  }

  if (
    input.modification === undefined ||
    !input.modification.reductionsOnly ||
    Math.abs(input.modification.priceChange) !== input.total
  ) {
    return undefined;
  }

  const remainingItemTotal = input.total - input.shipping;

  if (remainingItemTotal <= 0) {
    return undefined;
  }

  const productLine = productLines[0];

  return { ...productLine, gross: -remainingItemTotal };
}

/** The positive helyesbítő's one line: the paid increase, positive gross. */
export function increaseCorrectionLine(
  orderCode: string,
  gross: number,
  vat: InvoiceVat,
  brandName: string,
  language: MessageLanguage
): InvoiceLine {
  return {
    name: INVOICE_TEXT[language].increaseLineName(orderCode, brandName),
    quantity: 1,
    gross,
    vat,
  };
}
