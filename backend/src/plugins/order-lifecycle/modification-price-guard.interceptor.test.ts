import { describe, expect, it } from "vitest";
import { raisedTotalMessage } from "./modification-price-guard.interceptor";

describe("raisedTotalMessage", () => {
  it("keeps the existing HUF text and formats EUR order amounts", () => {
    expect(raisedTotalMessage(15_000, 20_000, "HUF")).toContain("15 000 Ft → 20 000 Ft");
    expect(raisedTotalMessage(1999, 2500, "EUR")).toContain("19,99 EUR → 25,00 EUR");
  });
});
