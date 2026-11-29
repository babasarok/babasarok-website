import { describe, expect, it } from "vitest";
import { SZAMLAZZ_URL, createSzamlazzHttpAgent, xmlResponseOf } from "./szamlazz-http-agent";
import type { FetchLike } from "./szamlazz-http-agent";

const XML = "<xmlszamla/>";

function jsonResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers });
}

describe("createSzamlazzHttpAgent", () => {
  it("posts the XML as multipart with the operation-named field", async () => {
    let captured: { contentType: string | null; body: FormData } | undefined;

    const fetchImpl: FetchLike = async (_url, init) => {
      const request = new Request(SZAMLAZZ_URL, init);
      captured = { contentType: request.headers.get("content-type"), body: await request.formData() };

      return jsonResponse(
        "<xmlszamlavalasz><sikeres>true</sikeres><szamlaszam>2026-1</szamlaszam><szamlanetto>100</szamlanetto><szamlabrutto>127</szamlabrutto></xmlszamlavalasz>"
      );
    };

    const agent = createSzamlazzHttpAgent({ fetch: fetchImpl });
    const result = await agent.createDocument({ action: "invoice", xml: XML });

    expect(captured?.contentType).toMatch(/^multipart\/form-data/);
    expect(captured?.body.has("action-xmlagentxmlfile")).toBe(true);

    const file = captured?.body.get("action-xmlagentxmlfile");

    if (!(file instanceof Blob)) {
      throw new Error("the XML did not ride the form as a file");
    }

    expect(file.name).toBe("xmlszamla-utf8.xml");
    expect(await file.text()).toBe(XML);

    expect(result).toEqual({ ok: true, documentNumber: "2026-1", netTotal: 100, grossTotal: 127 });
  });

  it("reports an Agent error from the XML body", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse(
        '<xmlszamlavalasz><sikeres>false</sikeres><hibakod>3</hibakod><hibauzenet><![CDATA[Bejelentkezési hiba]]></hibauzenet></xmlszamlavalasz>'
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
