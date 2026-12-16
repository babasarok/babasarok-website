import { describe, expect, it } from "vitest";
import { orderRecoveryUrl, paymentConfirmationRedirect } from "./redirect";

describe("paymentConfirmationRedirect", () => {
  it("moves the order code into the order page's path, preserving the payment surface's params", () => {
    expect(
      paymentConfirmationRedirect(
        "/payment/confirmation",
        new URLSearchParams("orderCode=ABC123&token=pay1&paymentId=p2")
      )
    ).toBe("/orders/ABC123?token=pay1&paymentId=p2");
  });

  it("follows the page's own locale prefix", () => {
    expect(
      paymentConfirmationRedirect(
        "/hu/payment/confirmation",
        new URLSearchParams("orderCode=ABC123")
      )
    ).toBe("/hu/orders/ABC123");
    expect(
      paymentConfirmationRedirect(
        "/sk/payment/confirmation",
        new URLSearchParams("orderCode=ABC123")
      )
    ).toBe("/sk/orders/ABC123");
    expect(
      paymentConfirmationRedirect("/payment/confirmation", new URLSearchParams("orderCode=ABC123"))
    ).toBe("/orders/ABC123");
  });

  it("drops the code from the query and forwards without params when none survive", () => {
    expect(
      paymentConfirmationRedirect("/payment/confirmation", new URLSearchParams("orderCode=ABC123"))
    ).toBe("/orders/ABC123");
  });

  it("answers undefined without an order code (the recovery page takes over)", () => {
    expect(
      paymentConfirmationRedirect("/payment/confirmation", new URLSearchParams())
    ).toBeUndefined();
    expect(
      paymentConfirmationRedirect(
        "/payment/confirmation",
        new URLSearchParams("orderCode=&token=pay1")
      )
    ).toBeUndefined();
  });

  it("encodes the order code for the path", () => {
    expect(
      paymentConfirmationRedirect(
        "/payment/confirmation",
        new URLSearchParams([["orderCode", "A&B C"]])
      )
    ).toBe("/orders/A%26B%20C");
  });
});

describe("orderRecoveryUrl", () => {
  it("addresses the recovery page per locale", () => {
    expect(orderRecoveryUrl("hu")).toBe("/hu/orders");
    expect(orderRecoveryUrl("en")).toBe("/orders");
  });
});
