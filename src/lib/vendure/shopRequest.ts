import { z } from "zod";
import { isTokenRejection } from "@/lib/basket/tokenRejection";
import type { Reason } from "@/lib/basket/refusalText";
import type { StorefrontCode, StorefrontSelection } from "@/lib/storefront/policy";

/** Where the shop API's anonymous-session token lives between requests. */
export interface TokenStore {
  get(storefront: StorefrontCode): string | null;
  set(storefront: StorefrontCode, token: string): void;
  clear(storefront: StorefrontCode): void;
}

export interface ShopRequestDeps {
  fetch: typeof fetch;
  apiUrl: string;
  /**
   * The shop-API language per request: the fixed catalog language or a
   * browser function reading the page's locale when the API outlives a
   * single page.
   */
  languageCode: string | (() => string);
  getStorefront: () => Promise<StorefrontSelection>;
  /** The bearer-token session store; omitted for stateless (cookie-session) clients. */
  tokens?: TokenStore;
  /**
   * The fetch credentials mode: clients whose session rides httpOnly cookies
   * pass "include"; the default keeps the basket's same-origin behavior.
   */
  credentials?: RequestCredentials;
}

export interface Failure {
  reason: Reason;
  detail: string;
  stack?: string | undefined;
  tokenRejected?: boolean;
}

export type Result<T> = { ok: true; value: T } | { ok: false; failure: Failure };

export type ShopRequest = <Schema extends z.ZodType>(
  query: string,
  variables: Record<string, unknown>,
  schema: Schema
) => Promise<Result<z.output<Schema>>>;

const EnvelopeSchema = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        message: z.string(),
        extensions: z.object({ code: z.string().optional() }).optional(),
      })
    )
    .optional(),
});

function asFailure(error: unknown): Failure {
  if (error instanceof Error) {
    return {
      reason: "errors.network",
      detail: `${error.name}: ${error.message}`,
      stack: error.stack,
    };
  }

  return { reason: "errors.network", detail: String(error) };
}

/** One GraphQL document against the shop API: storefront headers, bearer session, parsed result. */
export function createShopRequest(deps: ShopRequestDeps): ShopRequest {
  function language(): string {
    return typeof deps.languageCode === "function" ? deps.languageCode() : deps.languageCode;
  }

  return async function request(query, variables, schema) {
    let storefront: StorefrontSelection;

    try {
      storefront = await deps.getStorefront();
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept-Language": language(),
      "vendure-token": storefront.token,
    };
    const token = deps.tokens?.get(storefront.storefront) ?? null;

    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }

    let response: Response;

    try {
      response = await deps.fetch(
        `${deps.apiUrl}/shop-api?languageCode=${encodeURIComponent(language())}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ query, variables }),
          ...(deps.credentials === undefined ? {} : { credentials: deps.credentials }),
        }
      );
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }

    const issued = response.headers.get("vendure-auth-token");

    if (issued !== null) {
      deps.tokens?.set(storefront.storefront, issued);
    }

    const status = `HTTP ${response.status.toString()}`;
    let body: unknown;

    try {
      body = await response.json();
    } catch (error) {
      const failure = asFailure(error);

      return {
        ok: false,
        failure: { ...failure, reason: "errors.server", detail: `${status}: ${failure.detail}` },
      };
    }

    const envelope = EnvelopeSchema.safeParse(body);

    if (!envelope.success) {
      return {
        ok: false,
        failure: { reason: "errors.server", detail: `${status}: ${JSON.stringify(body)}` },
      };
    }

    if (envelope.data.errors !== undefined && envelope.data.errors.length > 0) {
      return {
        ok: false,
        failure: {
          reason: "errors.server",
          detail: `${status}: ${envelope.data.errors.map((e) => e.message).join("; ")}`,
          tokenRejected: isTokenRejection(
            response.status,
            envelope.data.errors.flatMap((e) => e.extensions?.code ?? [])
          ),
        },
      };
    }

    const data = schema.safeParse(envelope.data.data);

    if (!data.success) {
      return {
        ok: false,
        failure: { reason: "errors.server", detail: `${status}: ${data.error.message}` },
      };
    }

    return { ok: true, value: data.data };
  };
}
