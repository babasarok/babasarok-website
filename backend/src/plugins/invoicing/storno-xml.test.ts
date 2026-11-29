import { describe, expect, it } from "vitest";
import { buildStornoXml } from "./storno-xml";

describe("buildStornoXml (xmlszamlast, docs.szamlazz.hu agent/reversing_invoice/xml)", () => {
  it("carries the fixed field order, the voided document's number and the SS type", () => {
    const xml = buildStornoXml({
      agentKey: "AGENT-KEY",
      documentNumber: "BAB-2026-6200",
      voidedAt: new Date("2026-11-29T10:00:00Z"),
    });

    expect(xml).toContain("xmlszamlast");
    expect(xml.indexOf("<szamlaagentkulcs>")).toBeLessThan(xml.indexOf("<eszamla>"));
    expect(xml.indexOf("<eszamla>")).toBeLessThan(xml.indexOf("<szamlaLetoltes>"));
    expect(xml.indexOf("<szamlaLetoltes>")).toBeLessThan(xml.indexOf("<valaszVerzio>"));
    expect(xml.indexOf("<valaszVerzio>")).toBeLessThan(xml.indexOf("<szamlaszam>"));
    expect(xml.indexOf("<szamlaszam>")).toBeLessThan(xml.indexOf("<keltDatum>"));
    expect(xml.indexOf("<keltDatum>")).toBeLessThan(xml.indexOf("<tipus>"));

    expect(xml).toContain("<szamlaagentkulcs>AGENT-KEY</szamlaagentkulcs>");
    expect(xml).toContain("<eszamla>false</eszamla>");
    expect(xml).toContain("<szamlaLetoltes>false</szamlaLetoltes>");
    expect(xml).toContain("<valaszVerzio>2</valaszVerzio>");
    expect(xml).toContain("<szamlaszam>BAB-2026-6200</szamlaszam>");
    expect(xml).toContain("<keltDatum>2026-11-29</keltDatum>");
    expect(xml).toContain("<tipus>SS</tipus>");
  });
});
