import { describe, expect, it } from "vitest";
import type { PaymentMethodQuote } from "./schemas";
import {
  barionRefusalKey,
  barionRetryErrorKey,
  confirmationArrival,
  confirmationView,
  parseConfirmationParams,
  paymentConfirmationUrl,
  paymentMethodsFor,
  POLL_BUDGET_MS,
  POLL_INTERVAL_MS,
} from "./barion";

describe("paymentMethodsFor", () => {
  const quote = (code: string, isEligible = true): PaymentMethodQuote => ({ code, isEligible });

  it("offers the eligible methods in the menu's order, whatever the API's", () => {
    expect(paymentMethodsFor([quote("bank-transfer"), quote("barion")])).toEqual([
      "barion",
      "bank-transfer",
    ]);
  });

  it("drops an ineligible method — the owner can attach a checker the buyer fails", () => {
    expect(paymentMethodsFor([quote("barion"), quote("bank-transfer", false)])).toEqual(["barion"]);
  });

  it("drops a method the site cannot handle", () => {
    expect(paymentMethodsFor([quote("barion"), quote("stripe")])).toEqual(["barion"]);
  });

  it("leaves the menu empty when the channel assigns nothing the site handles", () => {
    expect(paymentMethodsFor([quote("stripe", false)])).toEqual([]);
  });
});

describe("parseConfirmationParams", () => {
  it("reads the gateway redirect's order and payment ids", () => {
    expect(
      parseConfirmationParams(new URLSearchParams("orderCode=ABC123&paymentId=pay-1"))
    ).toEqual({ orderCode: "ABC123", paymentId: "pay-1" });
  });

  it("reads the wizard's failure redirect, which carries no payment id", () => {
    expect(parseConfirmationParams(new URLSearchParams("orderCode=ABC123"))).toEqual({
      orderCode: "ABC123",
      paymentId: undefined,
    });
  });

  it("reads the emailed payment link's token", () => {
    expect(parseConfirmationParams(new URLSearchParams("orderCode=ABC123&token=t-1"))).toEqual({
      orderCode: "ABC123",
      paymentId: undefined,
      token: "t-1",
    });
  });

  it("tells the emailed link's arrival from the gateway's return", () => {
    expect(confirmationArrival({ orderCode: "A", token: "t-1" })).toBe("link");
    expect(confirmationArrival({ orderCode: "A", paymentId: "p-1" })).toBe("gateway");
    expect(confirmationArrival({ orderCode: "A", paymentId: "p-1", token: "t-1" })).toBe("gateway");
    expect(confirmationArrival({ orderCode: "A" })).toBe("gateway");
  });

  it("refuses a redirect missing the order code", () => {
    expect(parseConfirmationParams(new URLSearchParams("paymentId=pay-1"))).toBeUndefined();
    expect(parseConfirmationParams(new URLSearchParams(""))).toBeUndefined();
  });

  it("refuses empty ids", () => {
    expect(
      parseConfirmationParams(new URLSearchParams("orderCode=&paymentId=pay-1"))
    ).toBeUndefined();
    expect(
      parseConfirmationParams(new URLSearchParams("orderCode=ABC123&paymentId="))
    ).toBeUndefined();
  });

  it("maps a retry refusal to its wording key and anything else to the generic one", () => {
    expect(barionRetryErrorKey('USER_INPUT_ERROR: {"code":"BARION_ORDER_STATE"}')).toBe(
      "refusals.BARION_ORDER_STATE"
    );
    expect(barionRetryErrorKey('USER_INPUT_ERROR: {"code":"BARION_INTENT_FAILED"}')).toBe(
      "refusals.BARION_INTENT_FAILED"
    );
    expect(barionRetryErrorKey("Network error")).toBe("refusals.BARION_INTENT_FAILED");
  });
});

describe("paymentConfirmationUrl", () => {
  it("addresses the confirmation page with the order code, prefixed for non-default locales", () => {
    expect(paymentConfirmationUrl("ABC123", "hu")).toBe("/payment/confirmation?orderCode=ABC123");
    expect(paymentConfirmationUrl("ABC123", "en")).toBe(
      "/en/payment/confirmation?orderCode=ABC123"
    );
  });

  it("encodes the order code for the query string", () => {
    expect(paymentConfirmationUrl("A&B C", "hu")).toBe("/payment/confirmation?orderCode=A%26B%20C");
  });
});

describe("confirmationView", () => {
  it("shows processing on arrival and while the payment runs", () => {
    expect(confirmationView(undefined, 0)).toBe("processing");
    expect(confirmationView("Processing", POLL_INTERVAL_MS)).toBe("processing");
  });

  it("renders by the polled status only", () => {
    expect(confirmationView("Succeeded", 0)).toBe("succeeded");
    expect(confirmationView("Failed", 0)).toBe("failed");
    expect(confirmationView("Expired", 0)).toBe("failed");
    expect(confirmationView("Succeeded", POLL_BUDGET_MS)).toBe("succeeded");
    expect(confirmationView("Failed", POLL_BUDGET_MS)).toBe("failed");
  });

  it("shows a switched order's bank-transfer outcome, not a failure", () => {
    expect(confirmationView("Switched", 0)).toBe("switched");
    expect(confirmationView("Switched", POLL_BUDGET_MS)).toBe("switched");
  });

  it("offers the actions for an unfinished payment reached from the emailed link", () => {
    // Abandoned on the gateway: the attempt stays Processing until the
    // window expires, but the buyer coming back from the email must act now.
    expect(confirmationView("Processing", 0, "link")).toBe("failed");
    expect(confirmationView(undefined, 0, "link")).toBe("processing");
    expect(confirmationView("Succeeded", 0, "link")).toBe("succeeded");
    expect(confirmationView("Switched", 0, "link")).toBe("switched");
    // The gateway's own return keeps waiting for the callback.
    expect(confirmationView("Processing", 0, "gateway")).toBe("processing");
  });

  it("stops on the budget with the processing copy kept", () => {
    expect(confirmationView(undefined, POLL_BUDGET_MS - 1)).toBe("processing");
    expect(confirmationView(undefined, POLL_BUDGET_MS)).toBe("stalled");
    expect(confirmationView("Processing", POLL_BUDGET_MS + POLL_INTERVAL_MS)).toBe("stalled");
  });
});

describe("barionRefusalKey", () => {
  it("maps the coded refusals to their locale keys", () => {
    expect(barionRefusalKey('{"code":"BARION_INTENT_FAILED"}')).toBe(
      "refusals.BARION_INTENT_FAILED"
    );
    expect(barionRefusalKey('{"code":"BARION_ORDER_STATE"}')).toBe("refusals.BARION_ORDER_STATE");
  });

  it("finds the code inside the API's error text", () => {
    expect(barionRefusalKey('HTTP 400: {"code":"BARION_INTENT_FAILED"}; other message')).toBe(
      "refusals.BARION_INTENT_FAILED"
    );
  });

  it("leaves plain text and other codes alone", () => {
    expect(barionRefusalKey("payment failed")).toBeUndefined();
    expect(barionRefusalKey('{"code":"CHECKOUT_INCOMPLETE"}')).toBeUndefined();
  });
});
