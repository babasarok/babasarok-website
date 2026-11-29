/**
 * The order → document mapping (ADR 0021 §6): pure decisions the
 * InvoicingService composes with the loaded order. Amounts ride the order's
 * own numbers — the XML builder does the VAT extraction, so the document can
 * never disagree with the order.
 */
import type { DemandInstrument } from "../../shared/demand";
import type { InvoiceBuyer, InvoiceKind, InvoiceLine } from "./invoice-xml";

/** The szamlaszamElotag registered in the owner's Számlázz.hu account. */
export const INVOICE_PREFIX = "BAB";

/** The COD branch's payment-method line on the végszámla. */
export const COD_FIZMOD = "Utánvét";

const BANK_CARD_FIZMOD = "Bankkártya";
const TRANSFER_FIZMOD = "Átutalás";
const SHIPPING_LINE_NAME = "Szállítás";
/** The deposit is collected against the 27% HU rate; the payment carries no rate of its own. */
export const DEPOSIT_VAT_PERCENT = 27;

/**
 * A line's VAT rate as a percent (Vendure's TaxLine values: 27 = 27%). An
 * entity without tax lines keeps 0 — never an invented rate.
 */
export function vatPercentOf(taxLines?: readonly { taxRate: number }[]): number {
  return (taxLines ?? []).reduce((sum, line) => sum + line.taxRate, 0);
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

export interface OrderLineSlice {
  name: string;
  quantity: number;
  gross: number;
  vatPercent: number;
}

export function depositLineName(orderCode: string): string {
  return `Előleg — Babasarok rendelés #${orderCode}`;
}

export function depositLine(orderCode: string, gross: number): InvoiceLine {
  return { name: depositLineName(orderCode), quantity: 1, gross, vatPercent: DEPOSIT_VAT_PERCENT };
}

export function orderInvoiceLines(
  lines: readonly OrderLineSlice[],
  shipping?: { gross: number; vatPercent: number }
): InvoiceLine[] {
  const documentLines: InvoiceLine[] = lines.map((line) => ({
    name: line.name,
    quantity: line.quantity,
    gross: line.gross,
    vatPercent: line.vatPercent,
  }));

  if (shipping !== undefined && shipping.gross > 0) {
    documentLines.push({
      name: SHIPPING_LINE_NAME,
      quantity: 1,
      gross: shipping.gross,
      vatPercent: shipping.vatPercent,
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
