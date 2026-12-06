// @vitest-environment jsdom
/**
 * Seam: the payment step's menu vs. the order's eligible payment methods —
 * the API's quotes (the channel's assignment plus the method's checker,
 * ADR 0022 decision 10) become the offered options; the site adds no rule.
 */
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import PaymentStep from "./PaymentStep.svelte";
import type { PaymentMethodId } from "@/lib/basket/barion";

afterEach(cleanup);

function renderStep(available: readonly PaymentMethodId[]): void {
  render(PaymentStep, {
    props: {
      locale: "hu",
      initial: undefined,
      pending: false,
      onBack: undefined,
      payNow: false,
      available,
      deposit: null,
      remainder: null,
      onSelect: () => {},
      onContinue: () => {},
    },
  });
}

describe("PaymentStep's menu follows the eligible methods", () => {
  it("offers both methods when the order is eligible for both", async () => {
    renderStep(["barion", "bank-transfer"]);

    expect(await screen.findByTestId("payment-barion")).not.toBeNull();
    expect(screen.getByTestId("payment-bank-transfer")).not.toBeNull();
  });

  it("offers Barion only when the assignment offers Barion only", async () => {
    renderStep(["barion"]);

    expect(await screen.findByTestId("payment-barion")).not.toBeNull();
    expect(screen.queryByTestId("payment-bank-transfer")).toBeNull();
  });
});
