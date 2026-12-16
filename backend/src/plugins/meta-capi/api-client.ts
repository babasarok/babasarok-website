import { z } from "zod";
import {
  MetaCapiError,
  type MetaCapiClient,
  type MetaCapiFailure,
  type MetaCapiSendRequest,
  type MetaCapiSendResult,
} from "./meta-capi-client";

export const META_GRAPH_API_VERSION = "v27.0";
const META_GRAPH_BASE_URL = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
const DEFAULT_TIMEOUT_MS = 15_000;

const INVALID_TOKEN_CODES = new Set([190, 102]);
const THROTTLE_CODES = new Set([4, 17, 341, 80_004]);
const TRANSIENT_CODES = new Set([1, 2, 368]);

const SuccessResponseSchema = z.object({
  events_received: z.number().int().nonnegative(),
  fbtrace_id: z.string().optional(),
  messages: z.array(z.string()).optional(),
});

const GraphErrorSchema = z.object({
  error: z.object({
    message: z.string(),
    type: z.string().optional(),
    code: z.number().int().optional(),
    error_subcode: z.number().int().optional(),
    fbtrace_id: z.string().optional(),
  }),
});

export interface MetaCapiApiClientOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function classifyGraphError(status: number, body: unknown): MetaCapiFailure {
  const parsed = GraphErrorSchema.safeParse(body);

  if (!parsed.success) {
    const message = `Meta CAPI HTTP ${status} with unexpected error body`;

    if (status >= 500) {
      return { kind: "transient", status, message };
    }

    return { kind: "rejected", status, message };
  }

  const { message, code, error_subcode: subcode, fbtrace_id: fbtraceId } = parsed.data.error;

  if (code !== undefined && INVALID_TOKEN_CODES.has(code)) {
    return { kind: "invalidToken", status, code, subcode, fbtraceId, message };
  }

  if (code !== undefined && THROTTLE_CODES.has(code)) {
    return { kind: "throttled", status, code, subcode, fbtraceId, message };
  }

  if (status >= 500 || (code !== undefined && TRANSIENT_CODES.has(code))) {
    return { kind: "transient", status, code, fbtraceId, message };
  }

  return { kind: "rejected", status, code, subcode, fbtraceId, message };
}

function formatFailureMessage(failure: MetaCapiFailure): string {
  if (failure.kind === "unreachable") {
    return "Meta CAPI request failed to reach Graph API";
  }

  const codePart = failure.code === undefined ? "" : ` (code ${failure.code})`;
  const tracePart = failure.fbtraceId ? ` [fbtrace_id=${failure.fbtraceId}]` : "";

  return `Meta CAPI ${failure.kind} HTTP ${failure.status}${codePart}: ${failure.message}${tracePart}`;
}

export function createMetaCapiApiClient(options: MetaCapiApiClientOptions = {}): MetaCapiClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async sendEvents(request: MetaCapiSendRequest): Promise<MetaCapiSendResult> {
      const url =
        `${META_GRAPH_BASE_URL}/${encodeURIComponent(request.pixelId)}/events` +
        `?access_token=${encodeURIComponent(request.accessToken)}`;

      const payload: Record<string, unknown> = { data: request.events };

      if (request.testEventCode) {
        payload.test_event_code = request.testEventCode;
      }

      let response: Response;

      try {
        response = await doFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (cause) {
        const failure: MetaCapiFailure = { kind: "unreachable", cause };

        throw new MetaCapiError(failure, formatFailureMessage(failure));
      }

      let body: unknown;

      try {
        body = await response.json();
      } catch {
        body = undefined;
      }

      if (!response.ok) {
        const failure = classifyGraphError(response.status, body);

        throw new MetaCapiError(failure, formatFailureMessage(failure));
      }

      const parsed = SuccessResponseSchema.safeParse(body);

      if (!parsed.success) {
        const failure: MetaCapiFailure = {
          kind: "rejected",
          status: response.status,
          message: `Unexpected Meta CAPI success payload: ${parsed.error.message}`,
        };

        throw new MetaCapiError(failure, formatFailureMessage(failure));
      }

      return {
        eventsReceived: parsed.data.events_received,
        fbtraceId: parsed.data.fbtrace_id,
        messages: parsed.data.messages ?? [],
      };
    },
  };
}
