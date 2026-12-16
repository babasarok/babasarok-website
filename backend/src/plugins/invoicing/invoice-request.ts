/**
 * The order → document mapping (ADR 0021 §6): pure decisions the
 * InvoicingService composes with the loaded order. Amounts ride the order's
 * own numbers — the XML builder does the VAT extraction, so the document can
 * never disagree with the order.
 */
import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import { z } from "zod";
import type { DemandInstrument } from "../../shared/demand";
import type { MessageLanguage } from "../../shared/messages";
import { INVOICE_TEXT } from "./invoice-text";
import type { InvoiceVat } from "../tax/vat-mode";
import type { InvoiceBuyer, InvoiceKind, InvoiceLine } from "./invoice-xml";

/** The COD branch's payment-method line on the végszámla. */
export const COD_FIZMOD = "Utánvét";

const BANK_CARD_FIZMOD = "Bankkártya";
const TRANSFER_FIZMOD = "Átutalás";
/** A line's VAT rate as a percent (Vendure's TaxLine values: 27 = 27%). */
export function vatPercentOf(taxLines?: readonly { taxRate: number }[]): number | undefined {
  if (taxLines === undefined || taxLines.length === 0) {
    return undefined;
  }

  return taxLines.reduce((sum, line) => sum + line.taxRate, 0);
}

export function fizmodForMethod(methodCode: string): string | undefined {
  if (methodCode === "barion") {
    return BANK_CARD_FIZMOD;
  }

  if (methodCode === "bank-transfer") {
    return TRANSFER_FIZMOD;
  }

  return undefined;
}

export function isInvoiceSkipped(payment?: { metadata?: Record<string, unknown> }): boolean {
  return payment?.metadata?.["skipInvoice"] === true;
}

export interface OrderLineSlice {
  name: string;
  quantity: number;
  gross: number;
  vat: InvoiceVat;
}

export function depositLine(
  orderCode: string,
  gross: number,
  vat: InvoiceVat,
  brandName: string,
  language: MessageLanguage
): InvoiceLine {
  return {
    name: INVOICE_TEXT[language].depositLineName(orderCode, brandName),
    quantity: 1,
    gross,
    vat,
  };
}

/** The delta díjbekérő's one line: the deficit the buyer still owes. */
export function deficitLine(
  orderCode: string,
  gross: number,
  vat: InvoiceVat,
  brandName: string,
  language: MessageLanguage
): InvoiceLine {
  return {
    name: INVOICE_TEXT[language].deficitLineName(orderCode, brandName),
    quantity: 1,
    gross,
    vat,
  };
}

export function orderInvoiceLines(
  lines: readonly OrderLineSlice[],
  language: MessageLanguage,
  shipping?: { gross: number; vat: InvoiceVat }
): InvoiceLine[] {
  const documentLines: InvoiceLine[] = lines.map((line) => ({
    name: line.name,
    quantity: line.quantity,
    gross: line.gross,
    vat: line.vat,
  }));

  if (shipping !== undefined && shipping.gross > 0) {
    documentLines.push({
      name: INVOICE_TEXT[language].shippingLineName,
      quantity: 1,
      gross: shipping.gross,
      vat: shipping.vat,
    });
  }

  return documentLines;
}

/** The order's settlement branch: the deposit branch closes with a végszámla. */
export function settledDocumentKind(hasElolegszamla: boolean): InvoiceKind {
  return hasElolegszamla ? "vegszamla" : "szamla";
}

export interface OrderBuyerSlice {
  company: string | null;
  fullName: string | null;
  streetLine1: string | null;
  streetLine2: string | null;
  postalCode: string | null;
  city: string | null;
  countryCode: string | null;
  customerFirstName: string | null;
  customerLastName: string | null;
  customerEmailAddress: string | null;
}

export interface OrderAddressSlice {
  company?: string | null;
  fullName?: string | null;
  streetLine1?: string | null;
  streetLine2?: string | null;
  postalCode?: string | null;
  city?: string | null;
  countryCode?: string | null;
}

/**
 * The address a document is made out to: the billing address when the buyer
 * entered one (a pickup order's only address), else the delivery address. An
 * unset billing address is stored empty.
 */
export function buyerAddress(order: {
  billingAddress: OrderAddressSlice;
  shippingAddress: OrderAddressSlice;
}): OrderAddressSlice {
  const billing = order.billingAddress;
  const entered = [billing.streetLine1, billing.postalCode, billing.city].some(
    (part) => (part?.trim() ?? "") !== ""
  );

  if (entered) {
    return billing;
  }

  return order.shippingAddress;
}

export function invoiceBuyer(address: OrderBuyerSlice): InvoiceBuyer {
  const email = address.customerEmailAddress?.trim() ?? "";

  const buyer: InvoiceBuyer = {
    name: buyerName(address),
    zip: address.postalCode ?? "",
    city: address.city ?? "",
    street: streetAddress(address),
    countryCode: address.countryCode ?? "",
    ...(email === "" ? {} : { email }),
  };

  return buyer;
}

function buyerName(address: OrderBuyerSlice): string {
  const company = address.company?.trim() ?? "";

  if (company !== "") {
    return company;
  }

  const fullName = address.fullName?.trim() ?? "";

  if (fullName !== "") {
    return fullName;
  }

  return `${address.customerLastName ?? ""} ${address.customerFirstName ?? ""}`
    .split(" ")
    .filter((part) => part !== "")
    .join(" ")
    .trim();
}

function streetAddress(address: OrderBuyerSlice): string {
  return [address.streetLine1, address.streetLine2]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(" ");
}

/** The payment deadline in ISO date form: `now` plus `days` days. */
export function deadlineIn(days: number, now: Date): string {
  return isoDate(new Date(now.getTime() + days * 24 * 60 * 60 * 1000));
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export interface IssueJobData {
  orderCode: string;
  /** The kinds the order events fire; the helyesbítő rides the refund flow. */
  kind: Exclude<InvoiceKind, "helyesbito">;
  /** The díjbekérő's form, carried from the chosen option's demand instrument. */
  fizmod?: string;
  deadlineDays?: number;
  notifyTransfer?: boolean;
}

/**
 * The order-state events that fire a document: DepositPaid → előlegszámla,
 * PaymentSettled → the settlement's document (számla or végszámla, decided in
 * the job). Every other transition fires nothing.
 */
export function transitionJobData(toState: string, orderCode: string): IssueJobData | null {
  if (toState === "DepositPaid") {
    return { orderCode, kind: "elolegszamla" };
  }

  if (toState === "PaymentSettled") {
    return { orderCode, kind: "szamla" };
  }

  return null;
}

const FAILED_PAYMENT_STATES = new Set(["Error", "Declined", "Cancelled"]);

/**
 * An order's díjbekérő is withdrawn once the order is cancelled, or paid
 * (DepositPaid, PaymentSettled) by anything but a transfer: a díjbekérő a
 * transfer paid stays, as the owner's record of the pairing.
 */
export function withdrawsDijbekero(
  toState: string,
  payments: ReadonlyArray<{ method: string; state: string }>
): boolean {
  if (toState !== "Cancelled" && toState !== "DepositPaid" && toState !== "PaymentSettled") {
    return false;
  }

  return !payments.some(
    (payment) => payment.method === "bank-transfer" && !FAILED_PAYMENT_STATES.has(payment.state)
  );
}

const TransitionHistoryDataSchema = z.object({ from: z.string(), to: z.string() });

export function modifiedInLastModifyingSession(
  entriesNewestFirst: ReadonlyArray<{ type: HistoryEntryType; data: unknown }>
): boolean {
  let sawModification = false;

  for (const entry of entriesNewestFirst) {
    if (entry.type === HistoryEntryType.ORDER_MODIFIED) {
      sawModification = true;
      continue;
    }

    if (entry.type !== HistoryEntryType.ORDER_STATE_TRANSITION) {
      continue;
    }

    const transition = TransitionHistoryDataSchema.safeParse(entry.data);

    if (transition.success && transition.data.to === "Modifying") {
      return sawModification;
    }
  }

  return false;
}

/** The demand seam: a díjbekérő exists iff the chosen option's instrument says so. */
export function demandJobData(
  orderCode: string,
  instrument: DemandInstrument
): IssueJobData | null {
  if (instrument.kind !== "dijbekero") {
    return null;
  }

  return {
    orderCode,
    kind: "dijbekero",
    fizmod: instrument.fizmod,
    deadlineDays: instrument.deadlineDays,
  };
}
