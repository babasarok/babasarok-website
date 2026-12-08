/**
 * The Számlázz.hu Számla Agent client seam (ADR 0021 §6). One XML document
 * per call; the form field's name selects the operation. Implementations:
 * the HTTP client (test/live) and the in-process fake (no key configured).
 */

/** The form field names that select the Agent operation. */
export const SZAMLAZZ_ACTIONS = {
  invoice: "action-xmlagentxmlfile",
  storno: "action-szamla_agent_st",
  creditEntry: "action-szamla_agent_kifiz",
  queryXml: "action-szamla_agent_xml",
  deleteProForma: "action-szamla_agent_dijbekero_torlese",
} as const;

export type SzamlazzAction = keyof typeof SZAMLAZZ_ACTIONS;

/** One recorded payment on a queried document (`<kifizetesek><kifizetes>`). */
interface AgentPayment {
  date: string;
  method: string;
  /** Payment amount in the currency's minor units. */
  amount: number;
}

/** The fresh document state the reconciliation acts on (`szamla` XML response). */
export interface AgentDocumentState {
  documentNumber: string;
  /** The document type code: D díjbekérő, SZ számla, ES előlegszámla, VS végszámla, … */
  tipus: string;
  /** Currency whose minor units the amounts use. */
  currencyCode: string;
  /** Document gross in minor units. */
  gross: number;
  /** The payment deadline (fizetesiHataridoDatum), when the response carries it. */
  paymentDeadline?: string;
  payments: AgentPayment[];
}

export type AgentDocumentQuery =
  { ok: true; state: AgentDocumentState } | { ok: false; errorCode?: number; message: string };

export interface AgentQueryRequest {
  agentKey: string;
  /** The order's currency; a queried document in another currency is rejected. */
  currencyCode: string;
  documentNumber?: string;
  orderNumber?: string;
}

interface AgentDocumentResult {
  ok: true;
  /** The document number Számlázz.hu assigned (szamlaszam). */
  documentNumber: string;
  netTotal: number;
  grossTotal: number;
}

export interface AgentDocumentFailure {
  ok: false;
  /** The Agent's numeric error code, when the response carried one. */
  errorCode?: number;
  message: string;
}

export type AgentDocumentResponse = AgentDocumentResult | AgentDocumentFailure;

/**
 * The Agent's errors that ask to try again in a few minutes
 * (docs.szamlazz.hu agent/basics/error-codes, third-party-invoicing/
 * error-handling): 1, maintenance; 167, the test account's invoice limit
 * (never on a live account). Every other error is the request's own and a
 * retry would not fix it.
 */
const TRY_AGAIN_LATER = new Set([1, 167]);

export function asksToRetryLater(failure: AgentDocumentFailure): boolean {
  return failure.errorCode !== undefined && TRY_AGAIN_LATER.has(failure.errorCode);
}

const DUPLICATE_ORDER_NUMBER = new Set([71, 152]);

export function isDuplicateOrderNumber(failure: AgentDocumentFailure): boolean {
  return failure.errorCode !== undefined && DUPLICATE_ORDER_NUMBER.has(failure.errorCode);
}

export interface AgentDeleteRequest {
  agentKey: string;
  /** The díjbekérő's number (szamlaszam). */
  documentNumber: string;
}

export type AgentDeleteResponse = { ok: true } | AgentDocumentFailure;

/** The Agent's answer when the díjbekérő is already gone (or never existed). */
export const PRO_FORMA_NOT_FOUND = 335;

export interface SzamlazzAgent {
  createDocument(request: { action: SzamlazzAction; xml: string }): Promise<AgentDocumentResponse>;
  queryDocument(request: AgentQueryRequest): Promise<AgentDocumentQuery>;
  deleteProForma(request: AgentDeleteRequest): Promise<AgentDeleteResponse>;
}
