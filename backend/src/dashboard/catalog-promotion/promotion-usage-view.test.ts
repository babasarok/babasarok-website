import { describe, expect, it } from "vitest";
import { formatUsageSummary, orderStateLabel } from "./promotion-usage-view";

describe("formatUsageSummary", () => {
  it("formats unlimited usage", () => {
    expect(formatUsageSummary(4, null)).toEqual({
      countLabel: "4",
      remainingLabel: "Korlátlan",
      exhausted: false,
    });
  });

  it("formats remaining count when under limit", () => {
    expect(formatUsageSummary(1, 5)).toEqual({
      countLabel: "1 / 5",
      remainingLabel: "Még 4 felhasználható",
      exhausted: false,
    });
  });

  it("marks exhausted when used reaches or exceeds limit", () => {
    expect(formatUsageSummary(1, 1)).toEqual({
      countLabel: "1 / 1",
      remainingLabel: "Kimerült",
      exhausted: true,
    });
    expect(formatUsageSummary(3, 2)).toEqual({
      countLabel: "3 / 2",
      remainingLabel: "Kimerült",
      exhausted: true,
    });
  });
});

describe("orderStateLabel", () => {
  it("translates known states and falls back to raw state", () => {
    expect(orderStateLabel("PaymentSettled")).toBe("Fizetve");
    expect(orderStateLabel("Cancelled")).toBe("Törölve");
    expect(orderStateLabel("CustomState")).toBe("CustomState");
  });
});
