import { describe, expect, it } from "vitest";
import {
  additionalPaymentUpdateWanted,
  codRemainderUpdateWanted,
  type StayFacts,
} from "./update-triggers";

const PAID_IN_PART: StayFacts = { modifications: [], paid: 6000, orderTotal: 11_300 };

function withModifications(
  modifications: StayFacts["modifications"],
  base: StayFacts = PAID_IN_PART
): StayFacts {
  return { ...base, modifications };
}

describe("the additional-payment email trigger", () => {
  it("fires on an unsettled raise — the owner-driven deficit entry", () => {
    expect(
      additionalPaymentUpdateWanted(
        withModifications([
          { priceChange: 1200, hasPayment: false, hasRefund: false, paymentAmount: 0 },
        ])
      )
    ).toBe(true);
  });

  it("stays quiet on an empty stay — the GLS machine hop carries no modification", () => {
    expect(additionalPaymentUpdateWanted(PAID_IN_PART)).toBe(false);
  });

  it("stays quiet when the raise was paid through its modification", () => {
    expect(
      additionalPaymentUpdateWanted(
        withModifications([
          { priceChange: 1200, hasPayment: true, hasRefund: false, paymentAmount: 1200 },
        ])
      )
    ).toBe(false);
  });

  it("stays quiet on decreases and refunds", () => {
    expect(
      additionalPaymentUpdateWanted(
        withModifications([
          { priceChange: -1200, hasPayment: false, hasRefund: false, paymentAmount: 0 },
        ])
      )
    ).toBe(false);
    expect(
      additionalPaymentUpdateWanted(
        withModifications([
          { priceChange: -1200, hasPayment: false, hasRefund: true, paymentAmount: 0 },
        ])
      )
    ).toBe(false);
  });
});

describe("the COD-remainder email trigger", () => {
  it("fires when the stay raised the total without paying it", () => {
    expect(
      codRemainderUpdateWanted(
        withModifications([
          { priceChange: 1200, hasPayment: false, hasRefund: false, paymentAmount: 0 },
        ])
      )
    ).toBe(true);
  });

  it("stays quiet when the raise was paid online — the remainder did not move", () => {
    expect(
      codRemainderUpdateWanted(
        withModifications([
          { priceChange: 1200, hasPayment: true, hasRefund: false, paymentAmount: 1200 },
        ])
      )
    ).toBe(false);
  });

  it("stays quiet on decreases and on an empty stay", () => {
    expect(
      codRemainderUpdateWanted(
        withModifications([
          { priceChange: -800, hasPayment: false, hasRefund: false, paymentAmount: 0 },
        ])
      )
    ).toBe(false);
    expect(codRemainderUpdateWanted(PAID_IN_PART)).toBe(false);
  });

  it("weighs the stay's net: a raise offset by a paid amount does not fire", () => {
    expect(
      codRemainderUpdateWanted(
        withModifications([
          { priceChange: 1200, hasPayment: false, hasRefund: false, paymentAmount: 0 },
          { priceChange: 800, hasPayment: true, hasRefund: false, paymentAmount: 1200 },
        ])
      )
    ).toBe(true);
    expect(
      codRemainderUpdateWanted(
        withModifications([
          { priceChange: 1200, hasPayment: false, hasRefund: false, paymentAmount: 0 },
          { priceChange: -1200, hasPayment: false, hasRefund: false, paymentAmount: 0 },
        ])
      )
    ).toBe(false);
  });
});
