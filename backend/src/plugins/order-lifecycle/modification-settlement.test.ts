import { describe, expect, it } from "vitest";
import { modificationExitRefusal, modificationSettled } from "./modification-settlement";

const decrease = { priceChange: -3000, hasPayment: false, hasRefund: false };

describe("modificationSettled", () => {
  it("settles a decrease without a refund while the paid money stays within the new total", () => {
    expect(modificationSettled(decrease, 6000, 8300)).toBe(true);
  });

  it("leaves a decrease unsettled once the paid money exceeds the new total", () => {
    expect(modificationSettled(decrease, 11_300, 8300)).toBe(false);
  });

  it("settles a refunded decrease, a paid increase and a zero change", () => {
    expect(modificationSettled({ ...decrease, hasRefund: true }, 11_300, 8300)).toBe(true);
    expect(
      modificationSettled({ priceChange: 500, hasPayment: true, hasRefund: false }, 0, 0)
    ).toBe(true);
    expect(modificationSettled({ priceChange: 0, hasPayment: false, hasRefund: false }, 0, 0)).toBe(
      true
    );
  });

  it("leaves an unpaid increase unsettled", () => {
    expect(
      modificationSettled({ priceChange: 500, hasPayment: false, hasRefund: false }, 6000, 8800)
    ).toBe(false);
  });
});

describe("modificationExitRefusal", () => {
  it("lets a deposit order leave with its unrefunded decrease", () => {
    expect(modificationExitRefusal("DepositPaid", [decrease], 6000, 8300)).toBeUndefined();
  });

  it("refuses leaving with an owed refund, as Vendure does", () => {
    expect(modificationExitRefusal("PaymentSettled", [decrease], 11_300, 8300)).toBe(
      "message.cannot-transition-without-modification-payment"
    );
  });

  it("allows ArrangingAdditionalPayment whenever paid is below orderTotal, even with settled modifications", () => {
    expect(
      modificationExitRefusal("ArrangingAdditionalPayment", [decrease], 6000, 8300)
    ).toBeUndefined();
    expect(
      modificationExitRefusal(
        "ArrangingAdditionalPayment",
        [{ priceChange: 0, hasPayment: false, hasRefund: false }],
        6000,
        11_300
      )
    ).toBeUndefined();
  });

  it("refuses ArrangingAdditionalPayment when paid covers the total and all modifications are settled", () => {
    expect(modificationExitRefusal("ArrangingAdditionalPayment", [decrease], 8300, 8300)).toBe(
      "message.cannot-transition-no-additional-payments-needed"
    );
    expect(
      modificationExitRefusal("ArrangingAdditionalPayment", [decrease], 11_300, 8300)
    ).toBeUndefined();
    expect(modificationExitRefusal("ArrangingAdditionalPayment", [], 0, 0)).toBeUndefined();
  });
});
