import { describe, expect, it } from "vitest";
import { barionRefundLimitMessage, barionRemainingRefundMinorUnits } from "./barion-refund";

describe("barionRefundLimitMessage", () => {
  it("explains the chosen and remaining amounts in Hungarian", () => {
    expect(barionRefundLimitMessage(1500, 1499, "EUR")).toBe(
      "A kért visszatérítés összege (15,00 EUR) meghaladja a még visszatéríthető összeget (14,99 EUR)."
    );
  });

  it("computes the remaining amount from the payment ledger in minor units", () => {
    expect(barionRemainingRefundMinorUnits(1999, 500)).toBe(1499);
    expect(barionRemainingRefundMinorUnits(1999, 1999)).toBe(0);
  });
});
