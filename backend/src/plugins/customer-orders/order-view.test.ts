import { describe, expect, it } from "vitest";
import { paymentOptionsFor, oneLineSummary } from "./order-view";

const FULL = { kind: "full" } as const;
const DEPOSIT = { kind: "deposit", deposit: 6000 } as const;

describe("the payment options derivation", () => {
  it("offers both methods for the outstanding total on an unpaid order", () => {
    expect(
      paymentOptionsFor({
        state: "ArrangingPayment",
        arrangement: FULL,
        outstanding: 9500,
        barionOffered: true,
        bankTransferOffered: true,
      })
    ).toEqual([
      { method: "barion", amount: 9500 },
      { method: "bank-transfer", amount: 9500 },
    ]);
  });

  it("offers the deposit amount per the arrangement", () => {
    expect(
      paymentOptionsFor({
        state: "ArrangingPayment",
        arrangement: DEPOSIT,
        outstanding: 12_000,
        barionOffered: true,
        bankTransferOffered: true,
      })
    ).toEqual([
      { method: "barion", amount: 6000 },
      { method: "bank-transfer", amount: 6000 },
    ]);
  });

  it("offers the deficit on an additional-payment order", () => {
    expect(
      paymentOptionsFor({
        state: "ArrangingAdditionalPayment",
        arrangement: FULL,
        outstanding: 2400,
        barionOffered: true,
        bankTransferOffered: true,
      })
    ).toEqual([
      { method: "barion", amount: 2400 },
      { method: "bank-transfer", amount: 2400 },
    ]);
  });

  it("drops bank transfer where it cannot settle, keeping Barion", () => {
    expect(
      paymentOptionsFor({
        state: "ArrangingAdditionalPayment",
        arrangement: FULL,
        outstanding: 2400,
        barionOffered: true,
        bankTransferOffered: false,
      })
    ).toEqual([{ method: "barion", amount: 2400 }]);
  });

  it("offers nothing on a COD order and nothing owed", () => {
    expect(
      paymentOptionsFor({
        state: "DepositPaid",
        arrangement: DEPOSIT,
        outstanding: 6000,
        barionOffered: true,
        bankTransferOffered: true,
      })
    ).toEqual([]);
    expect(
      paymentOptionsFor({
        state: "PaymentSettled",
        arrangement: FULL,
        outstanding: 0,
        barionOffered: true,
        bankTransferOffered: true,
      })
    ).toEqual([]);
    expect(
      paymentOptionsFor({
        state: "Cancelled",
        arrangement: FULL,
        outstanding: 9500,
        barionOffered: true,
        bankTransferOffered: true,
      })
    ).toEqual([]);
  });
});

describe("the one-line configuration summary", () => {
  it("flattens the detail lines and trims the indentation", () => {
    expect(oneLineSummary("Anyag: Pamut\n  Hossz: 150 cm\n    Szegély: Igen")).toBe(
      "Anyag: Pamut, Hossz: 150 cm, Szegély: Igen"
    );
  });

  it("keeps null without details", () => {
    expect(oneLineSummary(null)).toBeNull();
    expect(oneLineSummary("")).toBeNull();
  });
});
