// @vitest-environment jsdom
/**
 * Seam: the payment step's offered methods vs. the order's currency — the EUR
 * storefront is Barion prepay only (ADR 0022 MVP), the HU one also takes bank
 * transfer.
 */
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import PaymentStep from "./PaymentStep.svelte";

afterEach(cleanup);

function renderStep(currencyCode: string): void {
  render(PaymentStep, {
    props: {
      locale: "hu",
      initial: undefined,
      pending: false,
      onBack: undefined,
      payNow: false,
      currencyCode,
      deposit: null,
      remainder: null,
      onSelect: () => {},
      onContinue: () => {},
    },
  });
}

describe("PaymentStep methods per currency", () => {
  it("offers Barion and bank transfer to a HUF order", async () => {
    renderStep("HUF");

    expect(await screen.findByTestId("payment-barion")).not.toBeNull();
    expect(screen.getByTestId("payment-bank-transfer")).not.toBeNull();
  });

  it("offers Barion only to a EUR order", async () => {
    renderStep("EUR");

    expect(await screen.findByTestId("payment-barion")).not.toBeNull();
    expect(screen.queryByTestId("payment-bank-transfer")).toBeNull();
  });
});
