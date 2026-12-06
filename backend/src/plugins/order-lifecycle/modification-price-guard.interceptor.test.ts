import { describe, expect, it } from "vitest";
import { formatMoney } from "../../shared/currency";
import { raisedTotalMessage } from "./modification-price-guard.interceptor";

describe("raisedTotalMessage", () => {
  it("keeps the existing HUF text and formats EUR order amounts", () => {
    expect(raisedTotalMessage(15_000, 20_000, "HUF")).toContain(
      `${formatMoney(15_000, "HUF", "hu-HU")} → ${formatMoney(20_000, "HUF", "hu-HU")}`
    );
    expect(raisedTotalMessage(1999, 2500, "EUR")).toContain(
      `${formatMoney(1999, "EUR", "hu-HU")} → ${formatMoney(2500, "EUR", "hu-HU")}`
    );
  });
});
