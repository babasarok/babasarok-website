import { describe, expect, it } from "vitest";
import { hasSkippedInvoice } from "./invoicing-status";

describe("hasSkippedInvoice", () => {
  it("is true when a payment was recorded with skipInvoice", () => {
    expect(
      hasSkippedInvoice({
        payments: [{ method: "bank-transfer", state: "Settled", metadata: { skipInvoice: true } }],
      })
    ).toBe(true);
  });

  it("is true among other payments that carry their own metadata", () => {
    expect(
      hasSkippedInvoice({
        payments: [
          { method: "barion", state: "Settled", metadata: { role: "deposit" } },
          { method: "cod-remainder", state: "Settled", metadata: { skipInvoice: true } },
        ],
      })
    ).toBe(true);
  });

  it("is false when no payment skipped the invoice", () => {
    expect(
      hasSkippedInvoice({
        payments: [{ method: "barion", state: "Settled", metadata: { skipInvoice: false } }],
      })
    ).toBe(false);
    expect(
      hasSkippedInvoice({
        payments: [{ method: "barion", state: "Settled", metadata: {} }],
      })
    ).toBe(false);
    expect(
      hasSkippedInvoice({ payments: [{ method: "barion", state: "Settled", metadata: null }] })
    ).toBe(false);
    expect(hasSkippedInvoice({ payments: [] })).toBe(false);
    expect(hasSkippedInvoice({})).toBe(false);
  });

  it("is false for entities it cannot parse", () => {
    expect(hasSkippedInvoice(null)).toBe(false);
    expect(hasSkippedInvoice({ payments: [{ metadata: "skipped" }] })).toBe(false);
  });
});
