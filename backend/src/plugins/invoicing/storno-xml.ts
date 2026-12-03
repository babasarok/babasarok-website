/**
 * The Számla Agent storno request (`xmlszamlast`, docs.szamlazz.hu
 * agent/reversing_invoice/xml — the field order is fixed). The storno voids
 * one issued document by its number; the answer is the shared
 * `xmlszamlavalasz` shape the Agent's invoice response parser already reads.
 */
import { isoDate } from "./invoice-request";

export interface StornoRequest {
  agentKey: string;
  /** The number of the document being voided (szamlaszam). */
  documentNumber: string;
  voidedAt: Date;
}

export function buildStornoXml(request: StornoRequest): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xmlszamlast xmlns="http://www.szamlazz.hu/xmlszamlast" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.szamlazz.hu/xmlszamlast https://www.szamlazz.hu/szamla/docs/xsds/agentst/xmlszamlast.xsd">
  <beallitasok>
    <szamlaagentkulcs>${escape(request.agentKey)}</szamlaagentkulcs>
    <eszamla>false</eszamla>
    <szamlaLetoltes>false</szamlaLetoltes>
    <valaszVerzio>2</valaszVerzio>
  </beallitasok>
  <fejlec>
    <szamlaszam>${escape(request.documentNumber)}</szamlaszam>
    <keltDatum>${isoDate(request.voidedAt)}</keltDatum>
    <tipus>SS</tipus>
  </fejlec>
</xmlszamlast>`;
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
