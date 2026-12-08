import { describe, expect, it } from "vitest";
import {
  SZAMLAZZ_URL,
  createSzamlazzHttpAgent,
  deleteResponseOf,
  documentStateOf,
  queryXmlOf,
  xmlResponseOf,
} from "./szamlazz-http-agent";
import type { FetchLike } from "./szamlazz-http-agent";

const XML = "<xmlszamla/>";

function jsonResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers });
}

describe("createSzamlazzHttpAgent", () => {
  it("posts the XML as multipart with the operation-named field", async () => {
    let captured: { contentType: string | null; body: string } | undefined;

    const fetchImpl: FetchLike = async (_url, init) => {
      const request = new Request(SZAMLAZZ_URL, init);
      captured = { contentType: request.headers.get("content-type"), body: await request.text() };

      return jsonResponse(
        "<xmlszamlavalasz><sikeres>true</sikeres><szamlaszam>2026-1</szamlaszam><szamlanetto>100</szamlanetto><szamlabrutto>127</szamlabrutto></xmlszamlavalasz>"
      );
    };

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.createDocument({ action: "invoice", xml: XML });

    expect(captured?.contentType).toMatch(/^multipart\/form-data/);
    expect(captured?.body).toContain(
      `name="action-xmlagentxmlfile"; filename="xmlszamla-utf8.xml"`
    );
    expect(captured?.body).toContain(XML);

    expect(result).toEqual({ ok: true, documentNumber: "2026-1", netTotal: 100, grossTotal: 127 });
  });

  it("reports an Agent error from the XML body", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse(
        "<xmlszamlavalasz><sikeres>false</sikeres><hibakod>3</hibakod><hibauzenet><![CDATA[Bejelentkezési hiba]]></hibauzenet></xmlszamlavalasz>"
      );

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.createDocument({ action: "invoice", xml: XML });

    expect(result).toEqual({ ok: false, errorCode: 3, message: "Bejelentkezési hiba" });
  });

  it("reports an error arriving in the szlahu headers without an XML body", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse("", { szlahu_error_code: "55", szlahu_error: encodeURIComponent("Nem jó") });

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.createDocument({ action: "invoice", xml: XML });

    expect(result).toEqual({ ok: false, errorCode: 55, message: "Nem jó" });
  });

  it("reads the header's form encoding, where a plus is a space", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse("", {
        szlahu_error_code: "7",
        szlahu_error: "Hi%C3%A1nyz%C3%B3+adat%3A+vev%C5%91+c%C3%ADme+%28telep%C3%BCl%C3%A9s%29",
      });

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.createDocument({ action: "invoice", xml: XML });

    expect(result).toEqual({
      ok: false,
      errorCode: 7,
      message: "Hiányzó adat: vevő címe (település)",
    });
  });

  it("aborts a stalled request once timeoutMs elapses on createDocument, queryDocument and deleteProForma", async () => {
    const hangingFetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const reason: unknown = init.signal?.reason;

          reject(reason instanceof Error ? reason : new Error("aborted"));
        });
      });

    const agent = createSzamlazzHttpAgent({ fetch: hangingFetch, timeoutMs: 25 });

    await expect(agent.createDocument({ action: "invoice", xml: XML })).rejects.toThrow();
    await expect(
      agent.queryDocument({ agentKey: "KULCS", currencyCode: "HUF", orderNumber: "BAB-1" })
    ).rejects.toThrow();
    await expect(
      agent.deleteProForma({ agentKey: "KULCS", documentNumber: "D-BAB-1" })
    ).rejects.toThrow();
  });
});

describe("xmlResponseOf", () => {
  it("answers a failure for a body that is no xmlszamlavalasz at all", () => {
    const result = xmlResponseOf("invoice", "<html>boom</html>");

    if (result.ok) {
      throw new Error("expected a failure");
    }

    expect(result.message).toContain("nem volt értelmezhető");
  });
});

describe("queryDocument", () => {
  it("posts the query request as the action-szamla_agent_xml field", async () => {
    let captured: { contentType: string | null; body: string } | undefined;

    const fetchImpl: FetchLike = async (_url, init) => {
      const request = new Request(SZAMLAZZ_URL, init);
      captured = { contentType: request.headers.get("content-type"), body: await request.text() };

      return jsonResponse("<szamla/>");
    };

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    await agent.queryDocument({
      agentKey: "KULCS",
      orderNumber: "BABASAROK-1",
      currencyCode: "HUF",
    });

    expect(captured?.contentType).toMatch(/^multipart\/form-data/);
    expect(captured?.body).toContain(
      `name="action-szamla_agent_xml"; filename="xmlszamlakerd-utf8.xml"`
    );
    expect(captured?.body).toContain("<szamlaagentkulcs>KULCS</szamlaagentkulcs>");
    expect(captured?.body).toContain("<rendelesSzam>BABASAROK-1</rendelesSzam>");
    expect(captured?.body).toContain("<szamlaszam></szamlaszam>");
  });

  it("queries by document number when one is given", async () => {
    expect(
      queryXmlOf({ agentKey: "KULCS", currencyCode: "HUF", documentNumber: "BAB-2026-1" })
    ).toContain("<szamlaszam>BAB-2026-1</szamlaszam>");
    expect(
      queryXmlOf({ agentKey: "KULCS", currencyCode: "HUF", documentNumber: "BAB-2026-1" })
    ).toContain("<rendelesSzam></rendelesSzam>");
  });

  it("parses a HUF document (devizanem Ft) into the reconciliation state", async () => {
    const fetchImpl: FetchLike = async () => jsonResponse(QUERY_RESPONSE);

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.queryDocument({
      agentKey: "KULCS",
      orderNumber: "BABASAROK-1",
      currencyCode: "HUF",
    });

    if (!result.ok) {
      throw new Error(`expected a document state, got: ${result.message}`);
    }

    expect(result.state).toEqual({
      documentNumber: "BAB-2026-1",
      tipus: "D",
      currencyCode: "HUF",
      gross: 15_000,
      paymentDeadline: "2026-11-29",
      payments: [
        { date: "2026-11-28", method: "átutalás", amount: 6000 },
        { date: "2026-11-29", method: "átutalás", amount: 9000 },
      ],
    });
  });

  it("converts EUR document and payment decimals to minor units", async () => {
    const fetchImpl: FetchLike = async () => jsonResponse(EUR_QUERY_RESPONSE);

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.queryDocument({
      agentKey: "KULCS",
      orderNumber: "BABASAROK-1",
      currencyCode: "EUR",
    });

    if (!result.ok) {
      throw new Error(`expected a document state, got: ${result.message}`);
    }

    expect(result.state).toEqual({
      documentNumber: "BAB-2026-1",
      tipus: "D",
      currencyCode: "EUR",
      gross: 15_025,
      paymentDeadline: "2026-11-29",
      payments: [
        { date: "2026-11-28", method: "átutalás", amount: 5050 },
        { date: "2026-11-29", method: "átutalás", amount: 9975 },
      ],
    });
  });

  it("rejects a document-query currency that differs from the order currency", async () => {
    const fetchImpl: FetchLike = async () => jsonResponse(EUR_QUERY_RESPONSE);

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.queryDocument({
      agentKey: "KULCS",
      orderNumber: "BABASAROK-1",
      currencyCode: "HUF",
    });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.message).toContain("pénzneme");
    }
  });

  it("answers the Agent's error body, including the unknown-document code", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse(
        "<xmlszamlavalasz><sikeres>false</sikeres><hibakod>7</hibakod><hibauzenet>Hiányzó adat: számla xml.</hibauzenet></xmlszamlavalasz>"
      );

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.queryDocument({
      agentKey: "KULCS",
      orderNumber: "NOPE",
      currencyCode: "HUF",
    });

    expect(result).toEqual({ ok: false, errorCode: 7, message: "Hiányzó adat: számla xml." });
  });

  it("answers a failure for a garbled response body", async () => {
    const result = documentStateOf("<html>boom</html>", "HUF");

    if (result.ok) {
      throw new Error("expected a failure");
    }

    expect(result.message).toContain("nem volt értelmezhető");
  });
});

/**
 * The docs page's success shape: the document XML with the payment block (line bruttos before the
 * totals). A HUF document answers `devizanem` `Ft`, as the live account does.
 */
const QUERY_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<szamla xmlns="http://www.szamlazz.hu/szamla" xsi:schemaLocation="http://www.szamlazz.hu/szamla szamla.xsd">
    <alap>
        <szamlaszam>BAB-2026-1</szamlaszam>
        <tipus>D</tipus>
        <fizh>2026-11-29</fizh>
        <fizmod>credit_card</fizmod>
        <devizanem>Ft</devizanem>
    </alap>
    <tetelek>
        <tetel>
            <nev>Tétel</nev>
            <mennyiseg>1</mennyiseg>
            <brutto>456</brutto>
        </tetel>
    </tetelek>
    <osszegek>
        <afakulcsossz>
            <afakulcs>20</afakulcs>
            <brutto>557</brutto>
        </afakulcsossz>
        <totalossz>
            <netto>464</netto>
            <afa>93</afa>
            <brutto>15000</brutto>
        </totalossz>
    </osszegek>
    <kifizetesek>
        <kifizetes>
            <datum>2026-11-28</datum>
            <jogcim><![CDATA[átutalás]]></jogcim>
            <osszeg>6000</osszeg>
        </kifizetes>
        <kifizetes>
            <datum>2026-11-29</datum>
            <jogcim>átutalás</jogcim>
            <osszeg>9000</osszeg>
        </kifizetes>
    </kifizetesek>
</szamla>`;

const EUR_QUERY_RESPONSE = QUERY_RESPONSE.replace("<devizanem>Ft", "<devizanem>EUR")
  .replace("<netto>464</netto>", "<netto>118.31</netto>")
  .replace("<afa>93</afa>", "<afa>31.94</afa>")
  .replace("<brutto>15000</brutto>", "<brutto>150.25</brutto>")
  .replace("<osszeg>6000</osszeg>", "<osszeg>50.50</osszeg>")
  .replace("<osszeg>9000</osszeg>", "<osszeg>99.75</osszeg>");

describe("deleteProForma", () => {
  it("posts the díjbekérő's number as the delete operation's field, never the order number", async () => {
    let captured: string | undefined;

    const fetchImpl: FetchLike = async (_url, init) => {
      captured = await new Request(SZAMLAZZ_URL, init).text();

      return jsonResponse("<xmlszamladbkdelvalasz><sikeres>true</sikeres></xmlszamladbkdelvalasz>");
    };

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.deleteProForma({ agentKey: "KULCS", documentNumber: "D-BAB-3" });

    expect(result).toEqual({ ok: true });
    expect(captured).toContain(`name="action-szamla_agent_dijbekero_torlese"`);
    expect(captured).toContain("<szamlaagentkulcs>KULCS</szamlaagentkulcs>");
    expect(captured).toContain("<szamlaszam>D-BAB-3</szamlaszam>");
    expect(captured).not.toContain("rendelesszam");
  });

  it("reads the Agent's refusal, e.g. a díjbekérő already gone", () => {
    expect(
      deleteResponseOf(
        "<xmlszamladbkdelvalasz><sikeres>false</sikeres><hibakod>335</hibakod><hibauzenet><![CDATA[nincs ilyen díjbekérő a rendszerben]]></hibauzenet></xmlszamladbkdelvalasz>"
      )
    ).toEqual({ ok: false, errorCode: 335, message: "nincs ilyen díjbekérő a rendszerben" });
  });
});
