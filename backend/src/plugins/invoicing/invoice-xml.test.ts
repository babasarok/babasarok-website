import { describe, expect, it, vi } from "vitest";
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
  currencyCode: "HUF",
  orderCode: "BR1001",
  prefix: "BAB",
  fizmod: "Bankkártya",
  language: "hu",
  paid: true,
  deadline: "2026-11-29",
  buyer: BUYER,
  lines: [{ name: "Szalag 150 cm", quantity: 1, gross: 2400, vat: { kind: "rate", percent: 27 } }],
  agentKey: "k".repeat(42),
};

describe("netOf", () => {
  it("extracts the 27% ÁFA from a gross forint amount", () => {
    expect(netOf(2400, 27)).toBe(1890);
    expect(netOf(6000, 27)).toBe(4724);
  });

  it("rounds negative amounts symmetrically", () => {
    expect(netOf(-2400, 27)).toBe(-1890);
    expect(netOf(-8000, 27)).toBe(-6299);
    expect(netOf(-3, 20)).toBe(-3);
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
      lines: [{ name: "Szalag", quantity: 3, gross: 3600, vat: { kind: "rate", percent: 27 } }],
    });

    // 3600 gross → net 2835; unit 945 × 3 = 2835 exactly
    expect(xml).toContain("<nettoEgysegar>945</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>2835</nettoErtek>");
    expect(xml).toContain("<afaErtek>765</afaErtek>");
    expect(xml).toContain("<bruttoErtek>3600</bruttoErtek>");
  });

  it("issues an AAM line with net equal to gross and no VAT", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      lines: [{ name: "Szalag", quantity: 3, gross: 3600, vat: { kind: "aam" } }],
    });

    expect(xml).toContain("<afakulcs>AAM</afakulcs>");
    expect(xml).toContain("<nettoEgysegar>1200</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>3600</nettoErtek>");
    expect(xml).toContain("<afaErtek>0</afaErtek>");
    expect(xml).toContain("<bruttoErtek>3600</bruttoErtek>");
  });

  it("splits an AAM line whose total does not divide by its quantity into whole-forint units", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      lines: [{ name: "Szalag", quantity: 3, gross: 10_000, vat: { kind: "aam" } }],
    });

    // 2 × 3333 + 1 × 3334 = 10 000, every unit × quantity exact
    expect(xml.match(/<tetel>/g)).toHaveLength(2);
    expect(xml).toContain("<mennyiseg>2</mennyiseg>");
    expect(xml).toContain("<nettoErtek>6666</nettoErtek>");
    expect(xml).toContain("<nettoEgysegar>3334</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>3334</nettoErtek>");
    expect(xml).not.toContain("<afaErtek>1</afaErtek>");
  });

  it("issues an AAM negative correction line", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      lines: [{ name: "Visszatérítés", quantity: 1, gross: -5000, vat: { kind: "aam" } }],
    });

    expect(xml).toContain("<afakulcs>AAM</afakulcs>");
    expect(xml).toContain("<nettoErtek>-5000</nettoErtek>");
    expect(xml).toContain("<afaErtek>0</afaErtek>");
  });

  it("builds an EUR AAM invoice in exact cents and follows the header XSD order", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      currencyCode: "EUR",
      language: "en",
      lines: [
        { name: "Szalag", quantity: 3, gross: 10_001, vat: { kind: "aam" } },
        { name: "Shipping", quantity: 1, gross: 1234, vat: { kind: "aam" } },
      ],
    });

    expect(xml).toContain("<penznem>EUR</penznem>");
    expect(xml).toContain("<arfolyamBank>MNB</arfolyamBank>");
    expect(xml).not.toContain("<arfolyam>");
    expect(xml).toContain("<szamlaNyelve>en</szamlaNyelve>");

    const header = xml.match(/<fejlec>([\s\S]*?)<\/fejlec>/)?.[1] ?? "";
    const orderedFields = [
      ...header.matchAll(/<(fizmod|penznem|szamlaNyelve|arfolyamBank|arfolyam|rendelesSzam)>/g),
    ].map((match) => match[1]);

    expect(orderedFields).toEqual([
      "fizmod",
      "penznem",
      "szamlaNyelve",
      "arfolyamBank",
      "rendelesSzam",
    ]);
    expect(xml).toContain("<nettoEgysegar>33.34</nettoEgysegar>");
    expect(
      [...xml.matchAll(/<bruttoErtek>([^<]*)<\/bruttoErtek>/g)].map((match) => centsOf(match[1]))
    ).toEqual([3333, 6668, 1234]);
    expectLineArithmetic(xml);
  });

  it("preserves an EUR standard-rate line total with VAT absorbing rounding", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      currencyCode: "EUR",
      lines: [{ name: "Szalag", quantity: 3, gross: 10_000, vat: { kind: "rate", percent: 27 } }],
    });

    expect(xml).toContain("<nettoEgysegar>26.25</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>78.75</nettoErtek>");
    expect(xml).toContain("<afaErtek>21.25</afaErtek>");
    expect(xml).toContain("<bruttoErtek>100.00</bruttoErtek>");
    expectLineArithmetic(xml);
  });

  it("does not reject a cent amount whose VAT rounds away", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      currencyCode: "EUR",
      lines: [{ name: "Szalag", quantity: 1, gross: 2, vat: { kind: "rate", percent: 27 } }],
    });

    expect(xml).toContain("<nettoEgysegar>0.02</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>0.02</nettoErtek>");
    expect(xml).toContain("<afaErtek>0.00</afaErtek>");
    expect(xml).toContain("<bruttoErtek>0.02</bruttoErtek>");
    expectLineArithmetic(xml);
  });

  it("issues an EUR correction using the order currency and exact negative cents", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      currencyCode: "EUR",
      kind: "helyesbito",
      helyesbitettSzamlaszam: "BAB-2026-6200",
      lines: [{ name: "Visszatérítés", quantity: 1, gross: -1234, vat: { kind: "aam" } }],
    });

    expect(xml).toContain("<penznem>EUR</penznem>");
    expect(xml).toContain("<arfolyamBank>MNB</arfolyamBank>");
    expect(xml).toContain("<helyesbitettSzamlaszam>BAB-2026-6200</helyesbitettSzamlaszam>");
    expect(xml).toContain("<nettoErtek>-12.34</nettoErtek>");
    expect(xml).toContain("<afaErtek>0.00</afaErtek>");
    expect(xml).toContain("<bruttoErtek>-12.34</bruttoErtek>");
    expectLineArithmetic(xml);
  });

  it("keeps the existing HUF invoice XML byte-identical", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T10:00:00.000Z"));

    try {
      expect(buildInvoiceXml(PAID_SZAMLA)).toMatchSnapshot();
    } finally {
      vi.useRealTimers();
    }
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

  it("issues the document in the request's language: en and sk are bilingual, hu stays Hungarian", () => {
    expect(buildInvoiceXml({ ...PAID_SZAMLA, language: "en" })).toContain(
      "<szamlaNyelve>en</szamlaNyelve>"
    );
    expect(buildInvoiceXml({ ...PAID_SZAMLA, language: "sk" })).toContain(
      "<szamlaNyelve>sk</szamlaNyelve>"
    );
    expect(buildInvoiceXml({ ...PAID_SZAMLA, language: "hu" })).toContain(
      "<szamlaNyelve>hu</szamlaNyelve>"
    );
  });

  it("words the lines' quantity unit in the document's language", () => {
    expect(buildInvoiceXml({ ...PAID_SZAMLA, language: "hu" })).toContain(
      "<mennyisegiEgyseg>db</mennyisegiEgyseg>"
    );
    expect(buildInvoiceXml({ ...PAID_SZAMLA, language: "en" })).toContain(
      "<mennyisegiEgyseg>pcs</mennyisegiEgyseg>"
    );
    expect(buildInvoiceXml({ ...PAID_SZAMLA, language: "sk" })).toContain(
      "<mennyisegiEgyseg>ks</mennyisegiEgyseg>"
    );
  });

  it("pairs the helyesbítő with the corrected document in the XSD's field order", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      kind: "helyesbito",
      helyesbitettSzamlaszam: "BAB-2026-6200",
      lines: [
        { name: "Visszatérítés", quantity: 1, gross: -5000, vat: { kind: "rate", percent: 27 } },
      ],
    });

    expect(xml).toContain("<helyesbitoszamla>true</helyesbitoszamla>");
    expect(xml).toContain("<helyesbitettSzamlaszam>BAB-2026-6200</helyesbitettSzamlaszam>");
    expect(xml.indexOf("<helyesbitettSzamlaszam>")).toBeLessThan(xml.indexOf("<szamlaszamElotag>"));
    expect(xml.indexOf("<helyesbitettSzamlaszam>")).toBeGreaterThan(xml.indexOf("<rendelesSzam>"));
    expect(xml).not.toContain("<elolegszamla>");
    expect(xml).not.toContain("<vegszamla>");
  });

  it("keeps the Agent's per-line arithmetic on the helyesbítő's negative line", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      kind: "helyesbito",
      helyesbitettSzamlaszam: "BAB-2026-6200",
      lines: [
        { name: "Visszatérítés", quantity: 1, gross: -5000, vat: { kind: "rate", percent: 27 } },
      ],
    });

    expect(xml).toContain("<nettoEgysegar>-3937</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>-3937</nettoErtek>");
    expect(xml).toContain("<afaErtek>-1063</afaErtek>");
    expect(xml).toContain("<bruttoErtek>-5000</bruttoErtek>");
  });

  it("mirrors a positive multi-quantity line's rounding on the negative correction", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      kind: "helyesbito",
      helyesbitettSzamlaszam: "BAB-2026-6200",
      lines: [{ name: "Párna", quantity: 2, gross: -8000, vat: { kind: "rate", percent: 27 } }],
    });

    expect(xml).toContain("<nettoEgysegar>-3150</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>-6300</nettoErtek>");
    expect(xml).toContain("<afaErtek>-1700</afaErtek>");
    expect(xml).toContain("<bruttoErtek>-8000</bruttoErtek>");
    expectLineArithmetic(xml);
  });

  it("splits a negative AAM correction whose total does not divide by its quantity", () => {
    const xml = buildInvoiceXml({
      ...PAID_SZAMLA,
      kind: "helyesbito",
      helyesbitettSzamlaszam: "BAB-2026-6200",
      lines: [{ name: "Párna", quantity: 3, gross: -10_000, vat: { kind: "aam" } }],
    });

    expect(xml.match(/<tetel>/g)).toHaveLength(2);
    expect(xml).toContain("<mennyiseg>1</mennyiseg>");
    expect(xml).toContain("<nettoEgysegar>-3334</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>-3334</nettoErtek>");
    expect(xml).toContain("<mennyiseg>2</mennyiseg>");
    expect(xml).toContain("<nettoEgysegar>-3333</nettoEgysegar>");
    expect(xml).toContain("<nettoErtek>-6666</nettoErtek>");
    expect(xml).toContain("<bruttoErtek>-3334</bruttoErtek>");
    expect(xml).toContain("<bruttoErtek>-6666</bruttoErtek>");
    expectLineArithmetic(xml);
  });
});

function expectLineArithmetic(xml: string): void {
  const lines = [...xml.matchAll(/<tetel>([\s\S]*?)<\/tetel>/g)];

  expect(lines.length).toBeGreaterThan(0);

  for (const [, line] of lines) {
    const quantity = Number(tagValue(line, "mennyiseg"));
    const unitNet = centsOf(tagValue(line, "nettoEgysegar"));
    const net = centsOf(tagValue(line, "nettoErtek"));
    const vat = centsOf(tagValue(line, "afaErtek"));
    const gross = centsOf(tagValue(line, "bruttoErtek"));

    expect(unitNet * quantity).toBe(net);
    expect(gross).toBe(net + vat);

    if (tagValue(line, "afakulcs") === "AAM") {
      expect(vat).toBe(0);
    }
  }
}

function tagValue(xml: string, tag: string): string {
  const value = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];

  if (value === undefined) {
    throw new Error(`Missing ${tag} in invoice line.`);
  }

  return value;
}

function centsOf(value: string): number {
  const [whole, fraction = ""] = value.split(".");

  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
