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
} as const;

export type SzamlazzAction = keyof typeof SZAMLAZZ_ACTIONS;

export interface AgentDocumentResult {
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

export interface SzamlazzAgent {
  createDocument(request: { action: SzamlazzAction; xml: string }): Promise<AgentDocumentResponse>;
}
