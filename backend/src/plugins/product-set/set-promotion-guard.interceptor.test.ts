import { describe, expect, it } from "vitest";
import { formatSetPromotionAmount } from "./set-promotion-guard.interceptor";

describe("formatSetPromotionAmount", () => {
  it("keeps the existing HUF detail and formats EUR in its minor units", () => {
    expect(formatSetPromotionAmount(1500, "HUF")).toBe("1500 Ft");
    expect(formatSetPromotionAmount(1999, "EUR")).toBe("19,99 EUR");
  });
});
