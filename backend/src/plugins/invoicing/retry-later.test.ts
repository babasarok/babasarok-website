import { describe, expect, it } from "vitest";
import { asksToRetryLater } from "./szamlazz-agent";
import { invoicingRetryDelay, SzamlazzBusy } from "./retry-later";

describe("asksToRetryLater", () => {
  it("retries only what the Agent asks to retry in a few minutes: maintenance, the test account's limit", () => {
    expect(asksToRetryLater({ ok: false, errorCode: 1, message: "Rendszerkarbantartás" })).toBe(
      true
    );
    expect(asksToRetryLater({ ok: false, errorCode: 167, message: "Teszt fiók" })).toBe(true);
    expect(asksToRetryLater({ ok: false, errorCode: 7, message: "Hiányzó adat" })).toBe(false);
    expect(asksToRetryLater({ ok: false, message: "HTTP 500" })).toBe(false);
  });
});

describe("invoicingRetryDelay", () => {
  it("spaces out the retries Számlázz.hu asked for, longer each attempt", () => {
    const busy = new SzamlazzBusy("A Számlázz.hu később kéri").message;

    expect(invoicingRetryDelay(busy, 1, 120_000)).toBe(120_000);
    expect(invoicingRetryDelay(busy, 3, 120_000)).toBe(360_000);
  });

  it("keeps Vendure's one second for every other retry", () => {
    expect(invoicingRetryDelay("A dokumentum még nem jelent meg", 3, 120_000)).toBe(1000);
    expect(invoicingRetryDelay(undefined, 1, 120_000)).toBe(1000);
  });
});
