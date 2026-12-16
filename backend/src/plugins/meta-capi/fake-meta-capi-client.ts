import type {
  MetaCapiClient,
  MetaCapiError,
  MetaCapiEvent,
  MetaCapiSendRequest,
  MetaCapiSendResult,
} from "./meta-capi-client";

export class FakeMetaCapiClient implements MetaCapiClient {
  readonly sent: MetaCapiSendRequest[] = [];
  private nextErrors: MetaCapiError[] = [];

  async sendEvents(request: MetaCapiSendRequest): Promise<MetaCapiSendResult> {
    const queuedError = this.nextErrors.shift();

    if (queuedError) {
      throw queuedError;
    }

    this.sent.push(request);

    return {
      eventsReceived: request.events.length,
      fbtraceId: `fake-trace-${this.sent.length}`,
      messages: [],
    };
  }

  eventsFor(eventId: string): MetaCapiEvent[] {
    return this.sent.flatMap((request) =>
      request.events.filter((event) => event.event_id === eventId)
    );
  }

  failNext(error: MetaCapiError): void {
    this.nextErrors.push(error);
  }

  reset(): void {
    this.sent.length = 0;
    this.nextErrors.length = 0;
  }
}
