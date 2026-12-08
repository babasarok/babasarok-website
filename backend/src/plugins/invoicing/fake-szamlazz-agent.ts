import type {
  AgentDeleteRequest,
  AgentDeleteResponse,
  AgentDocumentQuery,
  AgentDocumentResponse,
  AgentQueryRequest,
  SzamlazzAction,
  SzamlazzAgent,
} from "./szamlazz-agent";

/**
 * The in-process fake Agent: used when no Számlázz.hu key is configured
 * (local dev, integration tests without the test account) and in unit tests
 * that script outcomes. Records every request and answers with a generated
 * document number unless a failure is staged. Document queries answer from a
 * scripted store (keyed by order or document number); an unstaged query is
 * unknown.
 */
export class FakeSzamlazzAgent implements SzamlazzAgent {
  readonly requests: { action: SzamlazzAction; xml: string }[] = [];

  readonly queries: AgentQueryRequest[] = [];

  readonly deletions: AgentDeleteRequest[] = [];

  private failures: (AgentDocumentResponse | Error)[] = [];

  private queryResponses = new Map<string, AgentDocumentQuery>();

  stageFailure(response: AgentDocumentResponse): void {
    this.failures.push(response);
  }

  stageError(error: Error): void {
    this.failures.push(error);
  }

  /** Scripts the answer for a query by order number or document number. */
  stageQuery(reference: string, response: AgentDocumentQuery): void {
    this.queryResponses.set(reference, response);
  }

  async createDocument({
    action,
    xml,
  }: {
    action: SzamlazzAction;
    xml: string;
  }): Promise<AgentDocumentResponse> {
    this.requests.push({ action, xml });

    const staged = this.failures.shift();

    if (staged instanceof Error) {
      throw staged;
    }

    if (staged !== undefined) {
      return staged;
    }

    const number = 6200 + this.requests.length;

    return { ok: true, documentNumber: `FAKE-2026-${String(number)}`, netTotal: 0, grossTotal: 0 };
  }

  async queryDocument(request: AgentQueryRequest): Promise<AgentDocumentQuery> {
    this.queries.push(request);

    if (request.orderNumber !== undefined) {
      const staged = this.queryResponses.get(request.orderNumber);

      if (staged !== undefined) {
        return staged;
      }
    }

    if (request.documentNumber !== undefined) {
      const staged = this.queryResponses.get(request.documentNumber);

      if (staged !== undefined) {
        return staged;
      }
    }

    return {
      ok: false,
      errorCode: 7,
      message:
        "Hiányzó adat: számla xml (ismeretlen számlaszám, rendelésszám vagy külső azonosító).",
    };
  }

  async deleteProForma(request: AgentDeleteRequest): Promise<AgentDeleteResponse> {
    this.deletions.push(request);

    return { ok: true };
  }
}
