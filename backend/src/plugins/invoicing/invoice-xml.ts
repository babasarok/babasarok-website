/**
 * The Számla Agent invoice request (`xmlszamla`, XSD ground truth:
 * www.szamlazz.hu/szamla/docs/xsds/agent/xmlszamla.xsd). The Agent does no
 * arithmetic — the caller sends every amount and it only validates, per
 * line, that `nettoEgysegar × mennyiseg = nettoErtek` and
 * `nettoErtek + afaErtek = bruttoErtek` (errors 259–264). The builder
 * derives the amounts from the order's own numbers so the document can never
 * disagree with the order.
 */
import type { InvoiceVat } from "../tax/vat-mode";
import type { MessageLanguage } from "../../shared/messages";
import { currencyDigits, toMajorUnits } from "../../shared/currency";

export type InvoiceKind = "szamla" | "dijbekero" | "elolegszamla" | "vegszamla" | "helyesbito";

/** The IssuedDocument kinds (the stornó rides the `xmlszamlast` request, not this builder). */
export type DocumentKind = InvoiceKind | "storno";

export interface InvoiceLine {
  /** The document line's name (megnevezes). */
  name: string;
  quantity: number;
  /** The line's gross total in the order's stored minor units. */
  gross: number;
  vat: InvoiceVat;
}

export interface InvoiceBuyer {
  name: string;
  zip: string;
  city: string;
  street: string;
  /** ISO country code; HU is sent as its Hungarian name. */
  countryCode: string;
  email?: string;
}

export interface InvoiceRequest {
  kind: InvoiceKind;
  /** The order's currency; the Agent's amount fields use its major units. */
  currencyCode: string;
  /** The order code everywhere: rendelesSzam and szamlaKulsoAzon. */
  orderCode: string;
  /** The registered szamlaszamElotag of the invoicing account. */
  prefix: string;
  fizmod: string;
  /**
   * The document's language (szamlaNyelve): a non-Hungarian value makes
   * Számlázz.hu issue a bilingual (Hungarian + this language) document.
   */
  language: MessageLanguage;
  /** Whether the document is issued already marked paid (Barion branches). */
  paid: boolean;
  /** The payment deadline (ISO date), the caller's computation. */
  deadline: string;
  buyer: InvoiceBuyer;
  lines: InvoiceLine[];
  /** The előlegszámla's number the végszámla settles (explicit pairing). */
  elolegszamlaNumber?: string;
  /** The corrected document's number (the helyesbítő's pairing). */
  helyesbitettSzamlaszam?: string;
  agentKey: string;
}

const KIND_FLAGS: Record<InvoiceKind, string | null> = {
  szamla: null,
  dijbekero: "dijbekero",
  elolegszamla: "elolegszamla",
  vegszamla: "vegszamla",
  helyesbito: null,
};

const COUNTRY_NAMES: Record<string, string> = {
  HU: "Magyarország",
  SK: "Szlovákia",
};

/**
 * The net portion of a gross amount at `vatPercent`: with prices stored
 * gross, the extraction is ×100/(100+rate), rounded to the currency's minor
 * unit.
 */
export function netOf(gross: number, vatPercent: number): number {
  return Math.round((gross * 100) / (100 + vatPercent));
}

export function buildInvoiceXml(request: InvoiceRequest): string {
  const today = isoDate(new Date());
  const kindFlag = KIND_FLAGS[request.kind];
  const lines = request.lines.map((line) => invoiceLineXml(line, request.currencyCode)).join("\n");
  const currency = request.currencyCode === "HUF" ? "Ft" : request.currencyCode;
  // XSD: xmlszamla.xsd says MNB is automatic; omit <arfolyam>.
  const exchangeRateBank =
    request.currencyCode === "HUF" ? "" : "\n    <arfolyamBank>MNB</arfolyamBank>";
  const pairing =
    request.kind === "vegszamla" && request.elolegszamlaNumber !== undefined
      ? `\n      <elolegSzamlaszam>${escape(request.elolegszamlaNumber)}</elolegSzamlaszam>`
      : "";
  const corrective =
    request.kind === "helyesbito" && request.helyesbitettSzamlaszam !== undefined
      ? `\n    <helyesbitoszamla>true</helyesbitoszamla>\n    <helyesbitettSzamlaszam>${escape(request.helyesbitettSzamlaszam)}</helyesbitettSzamlaszam>`
      : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<xmlszamla xmlns="http://www.szamlazz.hu/xmlszamla" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="xmlszamla.xsd">
  <beallitasok>
    <szamlaagentkulcs>${escape(request.agentKey)}</szamlaagentkulcs>
    <eszamla>false</eszamla>
    <szamlaLetoltes>false</szamlaLetoltes>
    <valaszVerzio>2</valaszVerzio>
    <szamlaKulsoAzon>${escape(request.orderCode)}</szamlaKulsoAzon>
  </beallitasok>
  <fejlec>
    <keltDatum>${today}</keltDatum>
    <teljesitesDatum>${today}</teljesitesDatum>
    <fizetesiHataridoDatum>${request.deadline}</fizetesiHataridoDatum>
    <fizmod>${escape(request.fizmod)}</fizmod>
    <penznem>${escape(currency)}</penznem>
    <szamlaNyelve>${escape(request.language)}</szamlaNyelve>${exchangeRateBank}
    <rendelesSzam>${escape(request.orderCode)}</rendelesSzam>${kindFlag === null ? "" : `\n    <${kindFlag}>true</${kindFlag}>`}${pairing}${corrective}
    <szamlaszamElotag>${escape(request.prefix)}</szamlaszamElotag>${request.paid ? "\n    <fizetve>true</fizetve>" : ""}
    <arresAfa>false</arresAfa>
    <eusAfa>false</eusAfa>
  </fejlec>
  <elado>
  </elado>
  <vevo>
    <nev>${escape(request.buyer.name)}</nev>
    <orszag>${escape(COUNTRY_NAMES[request.buyer.countryCode] ?? request.buyer.countryCode)}</orszag>
    <irsz>${escape(request.buyer.zip)}</irsz>
    <telepules>${escape(request.buyer.city)}</telepules>
    <cim>${escape(request.buyer.street)}</cim>${request.buyer.email === undefined ? "" : `\n    <email>${escape(request.buyer.email)}</email>`}
    <sendEmail>true</sendEmail>
  </vevo>
  <tetelek>
${lines}
  </tetelek>
</xmlszamla>`;
}

function invoiceLineXml(line: InvoiceLine, currencyCode: string): string {
  if (line.vat.kind === "aam") {
    return aamLinesXml(line.name, line.quantity, line.gross, currencyCode);
  }

  if (currencyCode !== "HUF") {
    return rateLinesXml(line.name, line.quantity, line.gross, line.vat, currencyCode);
  }

  const netTotal = netOf(line.gross, line.vat.percent);
  const unitNet = line.quantity === 1 ? netTotal : Math.round(netTotal / line.quantity);
  const productNet = unitNet * line.quantity;

  return tetelXml(
    line.name,
    line.quantity,
    unitNet,
    String(line.vat.percent),
    line.gross - productNet,
    currencyCode
  );
}

/**
 * An exempt line: net is the gross and there is no VAT to absorb rounding,
 * so a total that does not divide by the quantity is split into at most two
 * minor-unit prices (the Agent checks unit × quantity = net exactly).
 */
function aamLinesXml(name: string, quantity: number, gross: number, currencyCode: string): string {
  const parts = splitAtMinorUnit(gross, quantity);

  return parts
    .map((part) => tetelXml(name, part.quantity, part.unit, "AAM", 0, currencyCode))
    .join("\n");
}

function rateLinesXml(
  name: string,
  quantity: number,
  grossAmount: number,
  vatRate: { kind: "rate"; percent: number },
  currencyCode: string
): string {
  const approximateNet = netOf(grossAmount, vatRate.percent);

  for (let offset = -5; offset <= 5; offset += 1) {
    const parts = splitAtMinorUnit(approximateNet + offset, quantity);
    const lines = parts.map((part) => {
      const net = part.unit * part.quantity;
      const vat = Math.round((net * vatRate.percent) / 100);

      return { part, vat, gross: net + vat };
    });
    const gross = lines.reduce((sum, item) => sum + item.gross, 0);

    if (gross === grossAmount) {
      return lines
        .map(({ part, vat }) =>
          tetelXml(name, part.quantity, part.unit, String(vatRate.percent), vat, currencyCode)
        )
        .join("\n");
    }
  }

  throw new Error(
    `The ${currencyCode} gross amount ${String(grossAmount)} cannot be represented exactly at ${String(vatRate.percent)}% VAT.`
  );
}

function splitAtMinorUnit(total: number, quantity: number): { quantity: number; unit: number }[] {
  const base = Math.floor(total / quantity);
  const raised = total - base * quantity;
  const parts = [
    { quantity: quantity - raised, unit: base },
    { quantity: raised, unit: base + 1 },
  ].filter((part) => part.quantity > 0);

  return parts;
}

function tetelXml(
  name: string,
  quantity: number,
  unitNet: number,
  afakulcs: string,
  vat: number,
  currencyCode: string
): string {
  const productNet = unitNet * quantity;

  return `    <tetel>
      <megnevezes>${escape(name)}</megnevezes>
      <mennyiseg>${quantity}</mennyiseg>
      <mennyisegiEgyseg>db</mennyisegiEgyseg>
      <nettoEgysegar>${amountOf(unitNet, currencyCode)}</nettoEgysegar>
      <afakulcs>${afakulcs}</afakulcs>
      <nettoErtek>${amountOf(productNet, currencyCode)}</nettoErtek>
      <afaErtek>${amountOf(vat, currencyCode)}</afaErtek>
      <bruttoErtek>${amountOf(productNet + vat, currencyCode)}</bruttoErtek>
    </tetel>`;
}

function amountOf(minor: number, currencyCode: string): string {
  return toMajorUnits(minor, currencyCode).toFixed(currencyDigits(currencyCode));
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
