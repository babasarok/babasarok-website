import { describe, expect, it } from "vitest";
import { bankAccountOf } from "./bank-account";
import { transferInstructions, type TransferOrder } from "./transfer-instructions";

const ACCOUNT = {
  beneficiary: "Koncsolné Halmi Noémi Mária",
  accountNumber: "10300002-10714839-49010016",
  iban: "HU91 1030 0002 1071 4839 4901 0016",
  swift: "MKKBHUHB",
};

const PLACED = new Date("2026-12-02T10:00:00Z");

function order(overrides: Partial<TransferOrder> = {}): TransferOrder {
  return {
    code: "YFX3W648L2N9BVDK",
    currencyCode: "HUF",
    totalWithTax: 10_000,
    shippingLines: [{ shippingMethod: { customFields: { deposit: 0 } } }],
    payments: [],
    ...overrides,
  };
}

describe("bankAccountOf", () => {
  it("reads the owner's account, trimmed, with the optional abroad fields", () => {
    expect(
      bankAccountOf({
        customFields: {
          transferBeneficiary: " Koncsolné Halmi Noémi Mária ",
          transferAccountNumber: "10300002-10714839-49010016",
          transferIban: "",
          transferSwift: null,
        },
      })
    ).toEqual({ ...ACCOUNT, iban: null, swift: null });
  });

  it("is null until both the beneficiary and the account number are entered", () => {
    expect(
      bankAccountOf({ customFields: { transferBeneficiary: "X", transferAccountNumber: " " } })
    ).toBeNull();
    expect(bankAccountOf({ customFields: { transferAccountNumber: "1" } })).toBeNull();
  });
});

describe("transferInstructions", () => {
  it("asks a full-prepay order's total, the order code as the reference, 8 days to pay", () => {
    expect(transferInstructions(order(), ACCOUNT, PLACED)).toEqual({
      ...ACCOUNT,
      amount: 10_000,
      currencyCode: "HUF",
      reference: "YFX3W648L2N9BVDK",
      deadline: "2026-12-10",
    });
  });

  it("asks only the deposit of a deferred order", () => {
    const deferred = order({
      totalWithTax: 52_700,
      shippingLines: [{ shippingMethod: { customFields: { deposit: 6000 } } }],
    });

    expect(transferInstructions(deferred, ACCOUNT, PLACED)?.amount).toBe(6000);
  });

  it("asks what a partial transfer left open, ignoring failed payments", () => {
    const partial = order({
      payments: [
        { state: "Settled", amount: 4000 },
        { state: "Declined", amount: 10_000 },
      ],
    });

    expect(transferInstructions(partial, ACCOUNT, PLACED)?.amount).toBe(6000);
  });

  it("is null once nothing is left to transfer, or without the owner's account", () => {
    expect(
      transferInstructions(
        order({ payments: [{ state: "Settled", amount: 10_000 }] }),
        ACCOUNT,
        PLACED
      )
    ).toBeNull();
    expect(transferInstructions(order(), null, PLACED)).toBeNull();
  });
});
