import type {
  AgentDeleteRequest,
  AgentDeleteResponse,
  AgentDocumentFailure,
  AgentDocumentQuery,
  AgentDocumentResponse,
  AgentQueryRequest,
  SzamlazzAction,
  SzamlazzAgent,
} from "./szamlazz-agent";
import { SZAMLAZZ_ACTIONS } from "./szamlazz-agent";
import { z } from "zod";
import { toMinorUnits } from "../../shared/currency";
import { currencyCodeOfSzamlazz } from "./szamlazz-currency";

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
  deleteProForma: "xmlszamladbkdel-utf8.xml",
};

export type FetchLike = typeof globalThis.fetch;

export const DEFAULT_SZAMLAZZ_TIMEOUT_MS = 30_000;

export function createSzamlazzHttpAgent(options: {
  fetch?: FetchLike;
  timeoutMs?: number;
}): SzamlazzAgent {
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SZAMLAZZ_TIMEOUT_MS;

  return {
    async createDocument({ action, xml }) {
      const body = new FormData();

      body.append(
        SZAMLAZZ_ACTIONS[action],
        new Blob([xml], { type: "text/xml" }),
        FIELD_FILE_NAMES[action]
      );

      const response = await doFetch(SZAMLAZZ_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();

      const headerError = headerErrorOf(response);

      if (headerError !== undefined) {
        return headerError;
      }

      return xmlResponseOf(action, text);
    },
    async queryDocument(request: AgentQueryRequest): Promise<AgentDocumentQuery> {
      const body = new FormData();

      body.append(
        SZAMLAZZ_ACTIONS.queryXml,
        new Blob([queryXmlOf(request)], { type: "text/xml" }),
        FIELD_FILE_NAMES.queryXml
      );

      const response = await doFetch(SZAMLAZZ_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();

      const headerError = headerErrorOf(response);

      if (headerError !== undefined) {
        return headerError;
      }

      return documentStateOf(text, request.currencyCode);
    },
    async deleteProForma(request: AgentDeleteRequest): Promise<AgentDeleteResponse> {
      const body = new FormData();

      body.append(
        SZAMLAZZ_ACTIONS.deleteProForma,
        new Blob([proFormaDeleteXmlOf(request)], { type: "text/xml" }),
        FIELD_FILE_NAMES.deleteProForma
      );

      const response = await doFetch(SZAMLAZZ_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();

      const headerError = headerErrorOf(response);

      if (headerError !== undefined) {
        return headerError;
      }

      return deleteResponseOf(text);
    },
  };
}

/**
 * The díjbekérő delete request (`xmlszamladbkdel`, docs.szamlazz.hu
 * agent/deleting_pro_forma_invoice/xml): by the document's number, never by
 * the order number (that would delete every díjbekérő carrying it).
 */
function proFormaDeleteXmlOf(request: AgentDeleteRequest): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xmlszamladbkdel xmlns="http://www.szamlazz.hu/xmlszamladbkdel" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.szamlazz.hu/xmlszamladbkdel https://www.szamlazz.hu/szamla/docs/xsds/dijbekerodel/xmlszamladbkdel.xsd">
  <beallitasok>
    <szamlaagentkulcs>${escapeXml(request.agentKey)}</szamlaagentkulcs>
  </beallitasok>
  <fejlec>
    <szamlaszam>${escapeXml(request.documentNumber)}</szamlaszam>
  </fejlec>
</xmlszamladbkdel>`;
}

/** The `xmlszamladbkdelvalasz` answer: `<sikeres>`, with `<hibakod>`/`<hibauzenet>` on failure. */
export function deleteResponseOf(body: string): AgentDeleteResponse {
  const successful = elementText(body, "sikeres");

  if (successful === "true") {
    return { ok: true };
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
    message: `A Számlázz.hu díjbekérő-törlés válasza nem volt értelmezhető: ${body.slice(0, 200)}`,
  };
}

/**
 * The query request (`xmlszamlaxml`, docs.szamlazz.hu agent/querying_xml/xml):
 * the field order is fixed and one identifier only.
 */
export function queryXmlOf(request: AgentQueryRequest): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xmlszamlaxml xmlns="http://www.szamlazz.hu/xmlszamlaxml" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="xmlszamlaxml.xsd">
  <szamlaagentkulcs>${escapeXml(request.agentKey)}</szamlaagentkulcs>
  <szamlaszam>${escapeXml(request.documentNumber ?? "")}</szamlaszam>
  <rendelesSzam>${escapeXml(request.orderNumber ?? "")}</rendelesSzam>
  <pdf>false</pdf>
  <szamlaKulsoAzon></szamlaKulsoAzon>
</xmlszamlaxml>`;
}

function headerErrorOf(response: Response): AgentDocumentFailure | undefined {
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
        : decodeURIComponent(message.replaceAll("+", " ")),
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

/** The document's own amounts and payments (docs.szamlazz.hu agent/querying_xml/response). */
const AgentDocumentStateSchema = z.object({
  documentNumber: z.string().min(1),
  tipus: z.string().min(1).max(4),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  gross: z.number().min(0),
  paymentDeadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  payments: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      method: z.string().min(1),
      amount: z.number(),
    })
  ),
});

/**
 * The query's success answer is the document XML itself (`<szamla>` root);
 * the error answer is the shared `xmlszamlavalasz` failure shape (error 7 =
 * unknown document). The per-line and per-rate `<brutto>` values come before
 * the totals, so the gross is read inside the `<totalossz>` block.
 */
export function documentStateOf(body: string, orderCurrencyCode: string): AgentDocumentQuery {
  if (!body.includes("<szamla")) {
    const errorCode = numberOrUndefined(elementText(body, "hibakod"));

    return {
      ok: false,
      errorCode,
      message:
        elementText(body, "hibauzenet") ??
        `A Számlázz.hu lekérdezés válasza nem volt értelmezhető: ${body.slice(0, 200)}`,
    };
  }

  const totals = sectionText(body, "totalossz");
  const gross = totals === undefined ? undefined : numberOrUndefined(elementText(totals, "brutto"));
  const devizanem = elementText(body, "devizanem");

  const parsed = AgentDocumentStateSchema.safeParse({
    documentNumber: elementText(body, "szamlaszam"),
    tipus: elementText(body, "tipus"),
    currencyCode: devizanem === undefined ? undefined : currencyCodeOfSzamlazz(devizanem),
    gross,
    paymentDeadline: elementText(body, "fizh"),
    payments: paymentsOf(body),
  });

  if (!parsed.success) {
    return {
      ok: false,
      message: `A Számlázz.hu lekérdezés válasza hiányos: ${parsed.error.message}`,
    };
  }

  if (parsed.data.currencyCode !== orderCurrencyCode) {
    return {
      ok: false,
      message: `A Számlázz.hu dokumentum pénzneme (${parsed.data.currencyCode}) eltér a rendelés pénznemétől (${orderCurrencyCode}).`,
    };
  }

  return {
    ok: true,
    state: {
      ...parsed.data,
      gross: toMinorUnits(parsed.data.gross, orderCurrencyCode),
      payments: parsed.data.payments.map((payment) => ({
        ...payment,
        amount: toMinorUnits(payment.amount, orderCurrencyCode),
      })),
    },
  };
}

function paymentsOf(body: string): { date: string; method: string; amount: number }[] {
  const block = sectionText(body, "kifizetesek");

  if (block === undefined) {
    return [];
  }

  const payments: { date: string; method: string; amount: number }[] = [];

  for (const entry of block.matchAll(/<kifizetes>([\s\S]*?)<\/kifizetes>/g)) {
    const date = elementText(entry[1], "datum");
    const method = elementText(entry[1], "jogcim");
    const amount = numberOrUndefined(elementText(entry[1], "osszeg"));

    if (date !== undefined && method !== undefined && amount !== undefined) {
      payments.push({ date, method, amount });
    }
  }

  return payments;
}

function sectionText(body: string, element: string): string | undefined {
  const match = body.match(new RegExp(String.raw`<${element}>([\s\S]*?)</${element}>`));

  return match === null ? undefined : match[1];
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
