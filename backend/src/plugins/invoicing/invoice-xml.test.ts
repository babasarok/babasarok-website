import { describe, expect, it } from "vitest";
import { buildInvoiceXml, netOf, type InvoiceRequest } from "./invoice-xml";

const BUYER = {
  name: "Teszt Vevő",
  zip: "3950",
  city: "Sárospatak",
  street: "Teszt utca 1.",
  countryCode: "HU",
  email: "vevo@babasarok.test",
};

const PAID_SZAMLA: InvoiceRequest = {
  kind: "szamla",
  orderCode: "BR1001",
  prefix: "BAB",
  fizmod: "Bankkártya",
  paid: true,
  deadline: "2026-11-29",
  buyer: BUYER,
  lines: [{ name: "Szalag 150 cm", quantity: 1, gross: 2400, vatPercent: 27 }],
  agentKey: "k".repeat(42),
};

describe("netOf", () => {
  it("extracts the 27% ÁFA from a gross forint amount", () => {
    expect(netOf(2400, 27)).toBe(1890);
    expect(netOf(6000, 27)).toBe(4724);
  });
});

describe("buildInvoiceXml", () => {
  it("satisfies the Agent's per-line arithmetic from the order's own numbers", () => {
    const xml = buildInvoiceXml(PAID_SZAMLA);

    expect(xml).toContain("<nettoEgysegar>1890</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>1890</nettoErtek>");
    expect(xml).toContain("<afaErtek>510</afaErtek>");
    expect(xml).toContain("<bruttoErtek>2400</bruttoErtek>");
    expect(xml).toContain("<afakulcs>27</afakulcs>");
  });

  it("keeps the product check exact on multi-quantity lines", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      lines: [{ name: "Szalag", quantity: 3, gross: 3600, vatPercent: 27 }],
    });

    // 3600 gross → net 2835; unit 945 × 3 = 2835 exactly
    expect(xml).toContain("<nettoEgysegar>945</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>2835</nettoErtek>");
    expect(xml).toContain("<afaErtek>765</afaErtek>");
    expect(xml).toContain("<bruttoErtek>3600</bruttoErtek>");
  });

  it("marks the Barion branches already paid and stamps the order code everywhere", () => {
    const xml = buildInvoiceXml(PAID_SZAMLA);

    expect(xml).toContain("<fizetve>true</fizetve>");
    expect(xml).toContain("<fizmod>Bankkártya</fizmod>");
    expect(xml).toContain("<rendelesSzam>BR1001</rendelesSzam>");
    expect(xml).toContain("<szamlaKulsoAzon>BR1001</szamlaKulsoAzon>");
    expect(xml).not.toContain("dijbekero");
    expect(xml).not.toContain("elolegszamla");
  });

  it("builds the díjbekérő unpaid, without the paid flag", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      kind: "dijbekero",
      paid: false,
      fizmod: "Átutalás",
    });

    expect(xml).toContain("<dijbekero>true</dijbekero>");
    expect(xml).not.toContain("<fizetve>");
    expect(xml).toContain("<fizmod>Átutalás</fizmod>");
  });

  it("pairs the végszámla with its előlegszámla explicitly", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      kind: "vegszamla",
      elolegszamlaNumber: "BAB-2026-1",
    });

    expect(xml).toContain("<vegszamla>true</vegszamla>");
    expect(xml).toContain("<elolegSzamlaszam>BAB-2026-1</elolegSzamlaszam>");
  });

  it("escapes the buyer's free-text fields", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      buyer: { ...BUYER, name: "Betörés & Társa <Kft>" },
    });

    expect(xml).toContain("Betörés &amp; Társa &lt;Kft&gt;");
    expect(xml).not.toContain("Betörés & Társa");
  });

  it("escapes the agent key and never echoes it elsewhere", () => {
    const xml = buildInvoiceXml(PAID_SZAMLA);

    expect(xml).toContain(`<szamlaagentkulcs>${"k".repeat(42)}</szamlaagentkulcs>`);
    expect(xml.match(/k{42}/g)).toHaveLength(1);
  });

  it("carries the buyer's email and the sendEmail flag", () => {
    const xml = buildInvoiceXml(PAID_SZAMLA);

    expect(xml).toContain("<email>vevo@babasarok.test</email>");
    expect(xml).toContain("<sendEmail>true</sendEmail>");
  });
});
