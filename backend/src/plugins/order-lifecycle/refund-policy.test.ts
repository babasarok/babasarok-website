import { describe, expect, it } from "vitest";
import { depositRefundRefused, refundPolicyStatus } from "./refund-policy";

describe("the deposit-refund gate (ADR 0021 §7)", () => {
  const started = new Date("2026-11-20T10:00:00Z");

  it("refuses the deposit refund once fulfillment started while unsettled", () => {
    expect(depositRefundRefused({ metadata: { role: "deposit" } }, started)).toBe(true);
    expect(depositRefundRefused({ metadata: { role: "deposit" } }, started, false)).toBe(true);
  });

  it("allows the deposit refund once the order has settled in full", () => {
    expect(depositRefundRefused({ metadata: { role: "deposit" } }, started, true)).toBe(false);
  });

  it("allows the deposit refund while fulfillment has not started", () => {
    expect(depositRefundRefused({ metadata: { role: "deposit" } }, null)).toBe(false);
  });

  it("never refuses the prepaid payment, started or not", () => {
    expect(depositRefundRefused({ metadata: { role: "full" } }, started)).toBe(false);
    expect(depositRefundRefused({ metadata: { role: "full" } }, null)).toBe(false);
  });

  it("never refuses a payment without the deposit role (manual settlement)", () => {
    expect(depositRefundRefused({ metadata: {} }, started)).toBe(false);
    expect(depositRefundRefused({ metadata: null }, started)).toBe(false);
  });
});

describe("the order page's refund-policy status", () => {
  it("says nothing is refundable without settled money", () => {
    expect(
      refundPolicyStatus({
        fulfillmentStarted: false,
        settledDeposits: 0,
        settledNonDeposits: 0,
        refundableTotal: 0,
      })
    ).toBe("none");
  });

  it("says full refund while fulfillment has not started", () => {
    expect(
      refundPolicyStatus({
        fulfillmentStarted: false,
        settledDeposits: 1,
        settledNonDeposits: 0,
        refundableTotal: 6000,
      })
    ).toBe("full");
    expect(
      refundPolicyStatus({
        fulfillmentStarted: false,
        settledDeposits: 0,
        settledNonDeposits: 1,
        refundableTotal: 20_000,
      })
    ).toBe("full");
  });

  it("says deposit-protected when the started order holds only the deposit", () => {
    expect(
      refundPolicyStatus({
        fulfillmentStarted: true,
        settledDeposits: 1,
        settledNonDeposits: 0,
        refundableTotal: 6000,
      })
    ).toBe("deposit-protected");
  });

  it("says partial-only for the started order's prepaid money", () => {
    expect(
      refundPolicyStatus({
        fulfillmentStarted: true,
        settledDeposits: 0,
        settledNonDeposits: 1,
        refundableTotal: 20_000,
      })
    ).toBe("partial-only");
  });

  it("says partial-only when the started order holds deposit and prepaid money", () => {
    expect(
      refundPolicyStatus({
        fulfillmentStarted: true,
        settledDeposits: 1,
        settledNonDeposits: 1,
        refundableTotal: 20_000,
      })
    ).toBe("partial-only");
  });

  it("says partial-only when a started deposit-only order has already settled in full", () => {
    expect(
      refundPolicyStatus({
        fulfillmentStarted: true,
        settledDeposits: 1,
        settledNonDeposits: 0,
        refundableTotal: 6000,
        orderSettled: true,
      })
    ).toBe("partial-only");
  });
});
