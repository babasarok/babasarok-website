// @vitest-environment jsdom
// Seam: ShippingStep's card layout and Collapse wiring vs. the selected
// shipping method's requiresAddress flag — the destination country leads the
// card above the method radios, and the address fields expand only for an
// address-gated method.
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShippingQuote } from "@/lib/basket/schemas";
import type { StorefrontState } from "@/lib/storefront/policy";

const storefrontState = vi.hoisted(() => {
  const current: StorefrontState = {
    status: "ready",
    selection: { storefront: "hu", currency: "HUF", token: "token" },
  };

  return {
    get: () => current,
    subscribe: (listener: (value: StorefrontState) => void) => {
      listener(current);

      return () => {};
    },
  };
});

vi.mock("@/lib/storefront/client", () => ({
  storefrontState,
}));

import ShippingStep from "./ShippingStep.svelte";

afterEach(cleanup);

const METHODS: ShippingQuote[] = [
  {
    id: "gls-cod",
    name: "GLS utánvéttel",
    description: "",
    priceWithTax: 1990,
    customFields: { requiresAddress: true, deposit: 0 },
  },
  {
    id: "pickup",
    name: "Személyes átvétel",
    description: "",
    priceWithTax: 0,
    customFields: { requiresAddress: false, deposit: 0 },
  },
];

function renderShipping(selectedId?: string): ReturnType<typeof render<typeof ShippingStep>> {
  return render(ShippingStep, {
    props: {
      locale: "hu",
      initial: { country: "HU", postalCode: "", city: "", street: "", houseNumber: "" },
      methods: METHODS,
      methodsLoaded: true,
      selectedId,
      methodPending: false,
      pending: false,
      currencyCode: "HUF",
      onMethod: () => Promise.resolve(true),
      onSave: () => {},
      onContinue: () => {},
      onBack: () => {},
    },
  });
}

describe("ShippingStep destination-first layout and address collapse", () => {
  it("renders the country row above the delivery method radios", async () => {
    renderShipping();

    const form = await screen.findByTestId("step-shipping");
    const firstChild = form.firstElementChild;
    const radioGroup = screen.getByRole("radiogroup");

    expect(firstChild?.textContent).toMatch(/^Ország/);
    expect(firstChild?.querySelector("select")).not.toBeNull();
    expect(
      (firstChild?.compareDocumentPosition(radioGroup) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("opens the address fields for an address-gated method and collapses them for personal pickup", async () => {
    const { rerender } = renderShipping("gls-cod");

    const form = await screen.findByTestId("step-shipping");
    const street = screen.getByLabelText(/^Utca/);

    expect(street.closest("[aria-hidden='true']")).toBeNull();

    await rerender({
      locale: "hu",
      initial: { country: "HU", postalCode: "", city: "", street: "", houseNumber: "" },
      methods: METHODS,
      methodsLoaded: true,
      selectedId: "pickup",
      methodPending: false,
      pending: false,
      currencyCode: "HUF",
      onMethod: () => Promise.resolve(true),
      onSave: () => {},
      onContinue: () => {},
      onBack: () => {},
    });

    expect(street.closest("[aria-hidden='true']")).not.toBeNull();
    expect(form.querySelector("select")?.closest("[aria-hidden='true']")).toBeNull();
  });
});
