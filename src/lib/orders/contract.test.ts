/**
 * Contract test: sends the customer-order page's shop-API documents from
 * createOrdersApi to a live shop API and fails when the schema rejects one
 * (unknown field, argument or type, invalid variable shape). Unauthorized
 * answers (null view) prove the schema accepted the document; the recovery
 * request uses a pair that matches nothing, so it emails nobody. Point it at
 * a test API, not production.
 * Skipped unless ORDER_CONTRACT_API_URL is set, e.g. against
 * `pnpm -C backend run e2e:server` (http://localhost:4000):
 * ORDER_CONTRACT_API_URL=http://localhost:4000 pnpm test
 */
import { describe, expect, it } from "vitest";
import { HU_SELECTION } from "@/lib/storefront/policy";
import { createOrdersApi } from "./api";

const apiUrl = process.env.ORDER_CONTRACT_API_URL;

const SCHEMA_REJECTION =
  /Cannot query field|Unknown (argument|type)|Unknown field|Variable "|of required type|Field "[^"]+" (of type|argument)|Fragment cannot be spread/;

describe.skipIf(apiUrl === undefined)("customer-order contract against the live shop API", () => {
  it("is accepted by the schema for every order-page document", async () => {
    const rejections: string[] = [];
    const api = createOrdersApi({
      apiUrl: apiUrl ?? "",
      languageCode: "hu",
      getStorefront: () => Promise.resolve(HU_SELECTION),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        const body: unknown = await response.clone().json();
        const text = JSON.stringify(body);

        if (SCHEMA_REJECTION.test(text) || response.status === 400) {
          rejections.push(...(text.match(/"message":"(?:[^"\\]|\\.)*"/g) ?? [text]));
        }

        return response;
      },
    });

    // Unauthorized (no session, no token, unknown code): the seam answers
    // null — and the schema accepted the document.
    const view = await api.customerOrder("contract-test");
    expect(view.ok).toBe(true);
    expect(view.ok && view.value).toBeNull();

    const exchanged = await api.exchangeCustomerOrderToken("contract-test", "contract-test");
    expect(exchanged.ok).toBe(true);
    expect(exchanged.ok && exchanged.value).toBeNull();

    // A pair that matches nothing: always true, no email sent.
    const link = await api.requestCustomerOrderLink("contract@example.com", "contract-test");
    expect(link.ok).toBe(true);
    expect(link.ok && link.value).toBe(true);

    expect([...new Set(rejections)]).toEqual([]);
  });
});
