import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { HU_SELECTION, type StorefrontSelection } from "@/lib/storefront/policy";
import { createShopQuery, ShopApiError } from "./transport";

function transportReturning(
  body: unknown,
  status = 200
): Parameters<typeof createShopQuery>[0] & {
  calls: Array<{
    url: string;
    body: unknown;
    acceptLanguage: string | null;
    vendureToken: string | null;
  }>;
} {
  const calls: Array<{
    url: string;
    body: unknown;
    acceptLanguage: string | null;
    vendureToken: string | null;
  }> = [];

  return {
    calls,
    apiUrl: "http://api.test",
    languageCode: "hu",
    getStorefront: () => Promise.resolve(HU_SELECTION),
    fetch: (input, init) => {
      if (typeof input !== "string" || typeof init?.body !== "string") {
        throw new TypeError("transport must send a string url and body");
      }

      const headers = new Headers(init.headers);

      calls.push({
        url: input,
        body: JSON.parse(init.body),
        acceptLanguage: headers.get("Accept-Language"),
        vendureToken: headers.get("vendure-token"),
      });

      return Promise.resolve(Response.json(body, { status }));
    },
  };
}

const request = {
  query: "{ n }",
  variables: { a: 1 },
  schema: z.object({ n: z.number() }),
};

describe("createShopQuery", () => {
  it("posts the query to the shop API in the configured language and parses data", async () => {
    const transport = transportReturning({ data: { n: 3 } });

    await expect(createShopQuery(transport)(request)).resolves.toEqual({ n: 3 });
    expect(transport.calls).toEqual([
      {
        url: "http://api.test/shop-api?languageCode=hu",
        body: { query: "{ n }", variables: { a: 1 } },
        acceptLanguage: "hu",
        vendureToken: "babasarok-hu",
      },
    ]);
  });

  it("throws the GraphQL error messages", async () => {
    const transport = transportReturning({ errors: [{ message: "a" }, { message: "b" }] });

    await expect(createShopQuery(transport)(request)).rejects.toThrow("a; b");
  });

  it("sends Accept-Language matching the query language", async () => {
    const transport = transportReturning({ data: { n: 3 } });

    await createShopQuery(transport)(request);
    expect(transport.calls[0].acceptLanguage).toBe("hu");
  });

  it("overrides the configured language per request", async () => {
    const transport = transportReturning({ data: { n: 3 } });

    await createShopQuery(transport)({ ...request, languageCode: "en" });
    expect(transport.calls[0].url).toBe("http://api.test/shop-api?languageCode=en");
    expect(transport.calls[0].acceptLanguage).toBe("en");
  });

  it("waits for the selected storefront and sends its channel token", async () => {
    let headers: Headers | undefined;
    const query = createShopQuery({
      apiUrl: "http://api.test",
      languageCode: "hu",
      getStorefront: () =>
        Promise.resolve({ storefront: "eur", currency: "EUR", token: "eur-channel-token" }),
      fetch: (_input, init) => {
        headers = new Headers(init?.headers);

        return Promise.resolve(Response.json({ data: { n: 3 } }));
      },
    });

    await query(request);

    expect(headers?.get("vendure-token")).toBe("eur-channel-token");
  });

  it("does not contact the shop API before the storefront selection resolves", async () => {
    let resolveSelection = (_selection: StorefrontSelection): void => {};
    const selection = new Promise<StorefrontSelection>((resolve) => {
      resolveSelection = resolve;
    });
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ data: { n: 3 } }))
    );
    const query = createShopQuery({
      apiUrl: "http://api.test",
      languageCode: "hu",
      getStorefront: () => selection,
      fetch,
    });
    const pending = query(request);

    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();

    resolveSelection(HU_SELECTION);
    await pending;

    expect(fetch).toHaveBeenCalledOnce();
  });

  it("throws on an HTTP error status", async () => {
    await expect(createShopQuery(transportReturning({}, 502))(request)).rejects.toBeInstanceOf(
      ShopApiError
    );
  });

  it("rejects data that does not match the schema", async () => {
    const transport = transportReturning({ data: { n: "x" } });

    await expect(createShopQuery(transport)(request)).rejects.toThrow();
  });
});
