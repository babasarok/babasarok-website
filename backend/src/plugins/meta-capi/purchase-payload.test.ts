import { describe, expect, it } from "vitest";
import {
  evaluatePurchaseSend,
  hashExternalId,
  normalizeAndHashEmail,
  type PurchaseOrderInput,
} from "./purchase-payload";

const NOW = 1_765_000_000;

function baseInput(overrides: Partial<PurchaseOrderInput> = {}): PurchaseOrderInput {
  return {
    orderCode: "BS-2026-0042",
    currencyCode: "HUF",
    totalWithTax: 24_900,
    eventTimeSeconds: NOW - 30,
    originDomain: "babasarok.net",
    customerEmail: "  John_Smith@Example.COM ",
    metaFbp: "fb.1.1596403881668.1116446470",
    metaFbc: "fb.1.1554763741205.IwAR0_abc",
    metaUserAgent: "Mozilla/5.0 (Linux)",
    lines: [
      { productVariantId: "12", quantity: 2, proratedUnitPriceWithTax: 10_000 },
      { productVariantId: "15", quantity: 1, proratedUnitPriceWithTax: 4900 },
    ],
    ...overrides,
  };
}

describe("evaluatePurchaseSend", () => {
  it("builds a Meta CAPI Purchase payload with hashed email, external_id, and major-unit prices", () => {
    const result = evaluatePurchaseSend(baseInput(), NOW);

    expect(result.send).toBe(true);

    if (!result.send) {
      return;
    }

    expect(result.event).toEqual({
      event_name: "Purchase",
      event_time: NOW - 30,
      event_id: "BS-2026-0042",
      event_source_url: "https://babasarok.net/",
      action_source: "website",
      user_data: {
        em: [normalizeAndHashEmail("john_smith@example.com")],
        external_id: [hashExternalId("BS-2026-0042")],
        fbp: "fb.1.1596403881668.1116446470",
        fbc: "fb.1.1554763741205.IwAR0_abc",
        client_user_agent: "Mozilla/5.0 (Linux)",
      },
      custom_data: {
        currency: "HUF",
        value: 24_900,
        content_type: "product",
        content_ids: ["12", "15"],
        contents: [
          { id: "12", quantity: 2, item_price: 10_000 },
          { id: "15", quantity: 1, item_price: 4900 },
        ],
        order_id: "BS-2026-0042",
      },
    });
  });

  it("converts EUR minor units to major units", () => {
    const result = evaluatePurchaseSend(
      baseInput({
        currencyCode: "EUR",
        totalWithTax: 6490,
        originDomain: "bellacot.eu",
        lines: [{ productVariantId: "12", quantity: 1, proratedUnitPriceWithTax: 6490 }],
      }),
      NOW
    );

    expect(result.send).toBe(true);

    if (!result.send) {
      return;
    }

    expect(result.event.event_source_url).toBe("https://bellacot.eu/");
    expect(result.event.custom_data.currency).toBe("EUR");
    expect(result.event.custom_data.value).toBe(64.9);
    expect(result.event.custom_data.contents[0].item_price).toBe(64.9);
  });

  it("skips when neither _fbp nor _fbc is present", () => {
    const result = evaluatePurchaseSend(baseInput({ metaFbp: null, metaFbc: null }), NOW);

    expect(result).toEqual({ send: false, reason: "no-handle" });
  });

  it("sends when only _fbc is present", () => {
    const result = evaluatePurchaseSend(baseInput({ metaFbp: null }), NOW);

    expect(result.send).toBe(true);
  });

  it("skips events older than 7 days", () => {
    const result = evaluatePurchaseSend(
      baseInput({ eventTimeSeconds: NOW - 7 * 24 * 60 * 60 - 1 }),
      NOW
    );

    expect(result).toEqual({ send: false, reason: "stale-event" });
  });
});
