import { describe, expect, it } from "vitest";
import { barionGatewayStatus } from "./barion-client";

describe("barionGatewayStatus", () => {
  it("keeps the terminal Barion verdicts", () => {
    expect(barionGatewayStatus("Succeeded")).toBe("Succeeded");
    expect(barionGatewayStatus("Failed")).toBe("Failed");
    expect(barionGatewayStatus("Expired")).toBe("Expired");
  });

  it("folds Barion's Canceled into Failed", () => {
    expect(barionGatewayStatus("Canceled")).toBe("Failed");
  });

  it("keeps every unresolved state Pending — the raw vocabulary stops at the client", () => {
    expect(barionGatewayStatus("Prepared")).toBe("Pending");
    expect(barionGatewayStatus("Started")).toBe("Pending");
    expect(barionGatewayStatus("Waiting")).toBe("Pending");
    expect(barionGatewayStatus("Authorized")).toBe("Pending");
    expect(barionGatewayStatus("PartiallySucceeded")).toBe("Pending");
    expect(barionGatewayStatus("something new")).toBe("Pending");
    expect(barionGatewayStatus("")).toBe("Pending");
  });
});
