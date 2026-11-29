import type { AgentDocumentResponse, SzamlazzAction, SzamlazzAgent } from "./szamlazz-agent";

/**
 * The in-process fake Agent: used when no Számlázz.hu key is configured
 * (local dev, integration tests without the test account) and in unit tests
 * that script outcomes. Records every request and answers with a generated
 * document number unless a failure is staged.
 */
export class FakeSzamlazzAgent implements SzamlazzAgent {
  readonly requests: { action: SzamlazzAction; xml: string }[] = [];

  private failures: AgentDocumentResponse[] = [];

  stageFailure(response: AgentDocumentResponse): void {
    this.failures.push(response);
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

    if (staged !== undefined) {
      return staged;
    }

    const number = 6200 + this.requests.length;

    return { ok: true, documentNumber: `FAKE-2026-${String(number)}`, netTotal: 0, grossTotal: 0 };
  }
}
