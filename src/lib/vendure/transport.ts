import { z } from "zod";
import type { StorefrontSelection } from "@/lib/storefront/policy";

export interface ShopTransport {
  fetch: typeof fetch;
  apiUrl: string;
  /** The default request language; each request may override it. */
  languageCode: string;
  getStorefront: () => Promise<StorefrontSelection>;
}

export interface ShopRequest<Schema extends z.ZodType> {
  query: string;
  variables?: Record<string, unknown>;
  schema: Schema;
  languageCode?: string;
}

export type ShopQuery = <Schema extends z.ZodType>(
  request: ShopRequest<Schema>
) => Promise<z.output<Schema>>;

export class ShopApiError extends Error {}

const EnvelopeSchema = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

export function createShopQuery(transport: ShopTransport): ShopQuery {
  return async ({ query, variables, schema, languageCode: requestLanguage }) => {
    const languageCode = requestLanguage ?? transport.languageCode;
    const storefront = await transport.getStorefront();
    const url = `${transport.apiUrl}/shop-api?languageCode=${encodeURIComponent(languageCode)}`;
    const headers = new Headers({
      "Content-Type": "application/json",
      "Accept-Language": languageCode,
    });

    if (storefront.storefront === "eur") {
      headers.set("vendure-token", storefront.token);
    }

    const response = await transport.fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      throw new ShopApiError(`Shop API HTTP ${response.status}`);
    }

    const envelope = EnvelopeSchema.parse(await response.json());

    if (envelope.errors !== undefined && envelope.errors.length > 0) {
      throw new ShopApiError(envelope.errors.map((error) => error.message).join("; "));
    }

    return schema.parse(envelope.data);
  };
}
