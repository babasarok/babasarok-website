import { describe, expect, it } from "vitest";
import { asksToRetryLater, isDuplicateOrderNumber } from "./szamlazz-agent";
import { invoicingRetryDelay, SzamlazzBusy, SzamlazzTransportError } from "./retry-later";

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

describe("isDuplicateOrderNumber", () => {
  it("recognises Számlázz.hu duplicate order-number codes 71 and 152", () => {
    expect(
      isDuplicateOrderNumber({ ok: false, errorCode: 71, message: "Már létező rendelésszám." })
    ).toBe(true);
    expect(
      isDuplicateOrderNumber({
        ok: false,
        errorCode: 152,
        message: "Már létező rendelésszám: BAB-1.",
      })
    ).toBe(true);
    expect(isDuplicateOrderNumber({ ok: false, errorCode: 1, message: "Karbantartás" })).toBe(
      false
    );
    expect(isDuplicateOrderNumber({ ok: false, message: "HTTP 500" })).toBe(false);
  });
});

describe("invoicingRetryDelay", () => {
  it("spaces out the retries Számlázz.hu asked for, longer each attempt", () => {
    const busy = new SzamlazzBusy("A Számlázz.hu később kéri").message;

    expect(invoicingRetryDelay(busy, 1, 120_000)).toBe(120_000);
    expect(invoicingRetryDelay(busy, 3, 120_000)).toBe(360_000);
  });

  it("spaces out transport and timeout errors, longer each attempt", () => {
    const transport = new SzamlazzTransportError("fetch failed").message;

    expect(invoicingRetryDelay(transport, 1, 120_000)).toBe(120_000);
    expect(invoicingRetryDelay(transport, 4, 120_000)).toBe(480_000);
  });

  it("keeps Vendure's one second for every other retry", () => {
    expect(invoicingRetryDelay("A dokumentum még nem jelent meg", 3, 120_000)).toBe(1000);
    expect(invoicingRetryDelay(undefined, 1, 120_000)).toBe(1000);
  });
});
