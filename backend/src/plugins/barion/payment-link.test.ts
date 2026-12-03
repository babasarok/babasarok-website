import { describe, expect, it } from "vitest";
import { paymentLinkToken, paymentLinkTokenMatches, paymentLinkUrl } from "./payment-link";

const SECRET = "a-test-secret-of-enough-length";

describe("paymentLinkToken", () => {
  it("is stable per order and differs between orders", () => {
    expect(paymentLinkToken(SECRET, "ORDER1")).toBe(paymentLinkToken(SECRET, "ORDER1"));
    expect(paymentLinkToken(SECRET, "ORDER1")).not.toBe(paymentLinkToken(SECRET, "ORDER2"));
  });

  it("depends on the secret", () => {
    expect(paymentLinkToken(SECRET, "ORDER1")).not.toBe(
      paymentLinkToken(`${SECRET}-other`, "ORDER1")
    );
  });
});

describe("paymentLinkTokenMatches", () => {
  it("accepts the order's own token", () => {
    expect(paymentLinkTokenMatches(SECRET, "ORDER1", paymentLinkToken(SECRET, "ORDER1"))).toBe(
      true
    );
  });

  it("refuses a missing, foreign, tampered or differently signed token", () => {
    const own = paymentLinkToken(SECRET, "ORDER1");

    expect(paymentLinkTokenMatches(SECRET, "ORDER1")).toBe(false);
    expect(paymentLinkTokenMatches(SECRET, "ORDER1", "")).toBe(false);
    expect(paymentLinkTokenMatches(SECRET, "ORDER1", paymentLinkToken(SECRET, "ORDER2"))).toBe(
      false
    );
    expect(paymentLinkTokenMatches(SECRET, "ORDER1", `${own.slice(0, -1)}x`)).toBe(false);
    expect(paymentLinkTokenMatches(SECRET, "ORDER1", `${own}x`)).toBe(false);
    expect(
      paymentLinkTokenMatches(SECRET, "ORDER1", paymentLinkToken(`${SECRET}-other`, "ORDER1"))
    ).toBe(false);
  });
});

describe("paymentLinkUrl", () => {
  it("addresses the confirmation page with the order code and the token", () => {
    expect(paymentLinkUrl("https://babasarok.net/", "ORDER1", "tok", "hu")).toBe(
      "https://babasarok.net/payment/confirmation?orderCode=ORDER1&token=tok"
    );
  });

  it("prefixes a non-default language's path", () => {
    expect(paymentLinkUrl("https://babasarok.net", "ORDER1", "tok", "en")).toBe(
      "https://babasarok.net/en/payment/confirmation?orderCode=ORDER1&token=tok"
    );
  });
});
