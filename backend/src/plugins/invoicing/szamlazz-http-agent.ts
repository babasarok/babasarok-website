import type { AgentDocumentResponse, SzamlazzAction, SzamlazzAgent } from "./szamlazz-agent";
import { SZAMLAZZ_ACTIONS } from "./szamlazz-agent";

/**
 * The real Számla Agent: an HTTPS multipart POST to the one endpoint, the
 * XML in a form field named after the operation. The Agent answers an XML
 * body (valaszVerzio 2: `xmlszamlavalasz`) carrying the document number or
 * the error; errors can also arrive as `szlahu_*` headers without an XML
 * body, so both are read.
 */
export const SZAMLAZZ_URL = "https://www.szamlazz.hu/szamla/";

/** The file name Számlázz.hu expects on the uploaded XML field. */
const FIELD_FILE_NAMES: Record<SzamlazzAction, string> = {
  invoice: "xmlszamla-utf8.xml",
  storno: "xmlszamlast-utf8.xml",
  creditEntry: "xmlszamlakifiz-utf8.xml",
  queryXml: "xmlszamlakerd-utf8.xml",
};

export type FetchLike = typeof globalThis.fetch;

export function createSzamlazzHttpAgent(options: { fetch?: FetchLike }): SzamlazzAgent {
  const doFetch = options.fetch ?? globalThis.fetch;

  return {
    async createDocument({ action, xml }) {
      const body = new FormData();

      body.append(
        SZAMLAZZ_ACTIONS[action],
        new Blob([xml], { type: "text/xml" }),
        FIELD_FILE_NAMES[action]
      );

      const response = await doFetch(SZAMLAZZ_URL, { method: "POST", body });
      const text = await response.text();

      const headerError = headerErrorOf(response);

      if (headerError !== undefined) {
        return headerError;
      }

      return xmlResponseOf(action, text);
    },
  };
}

function headerErrorOf(response: Response): AgentDocumentResponse | undefined {
  const code = response.headers.get("szlahu_error_code");
  const message = response.headers.get("szlahu_error");

  if (code === null && message === null) {
    return undefined;
  }

  return {
    ok: false,
    errorCode: code === null ? undefined : Number(code),
    message:
      message === null
        ? `HTTP ${String(response.status)} without an error message`
        : decodeURIComponent(message),
  };
}

/**
 * The flat `xmlszamlavalasz` shape (docs.szamlazz.hu agent/generating_invoice/
 * response): `<sikeres>` with the document number, or `<sikeres>false>` with
 * `<hibakod>`/`<hibauzenet>`.
 */
export function xmlResponseOf(action: SzamlazzAction, body: string): AgentDocumentResponse {
  const successful = elementText(body, "sikeres");

  if (successful === "true") {
    const documentNumber = elementText(body, "szamlaszam");

    if (documentNumber === undefined) {
      return { ok: false, message: `A Számlázz.hu válaszban nincs számlaszám (${action})` };
    }

    return {
      ok: true,
      documentNumber,
      netTotal: Number(elementText(body, "szamlanetto") ?? 0),
      grossTotal: Number(elementText(body, "szamlabrutto") ?? 0),
    };
  }

  if (successful === "false") {
    return {
      ok: false,
      errorCode: numberOrUndefined(elementText(body, "hibakod")),
      message: elementText(body, "hibauzenet") ?? "ismeretlen Számlázz.hu hiba",
    };
  }

  return {
    ok: false,
    message: `A Számlázz.hu válasza nem volt értelmezhető (${action}): ${body.slice(0, 200)}`,
  };
}

function elementText(body: string, element: string): string | undefined {
  const cdata = body.match(
    new RegExp(String.raw`<${element}><!\[CDATA\[([\s\S]*?)\]\]></${element}>`)
  );

  if (cdata !== null) {
    return cdata[1];
  }

  const plain = body.match(new RegExp(`<${element}>([^<]*)</${element}>`));

  return plain === null ? undefined : plain[1];
}

function numberOrUndefined(value: string | undefined): number | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : undefined;
}
