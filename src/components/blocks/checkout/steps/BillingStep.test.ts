// @vitest-environment jsdom
// Seam: the Számlázás step's note and same-as-shipping toggle vs. the selected
// shipping method's address requirements — methods without a delivery address
// drop the toggle and make the billing address mandatory, worded by the method
// kind (personal pickup vs. parcel point).
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import type { ShippingQuote } from "@/lib/basket/schemas";
import type { BillingValues } from "@/lib/basket/checkoutValues";
import BillingStep from "./BillingStep.svelte";

afterEach(cleanup);

const METHODS: ShippingQuote[] = [
  {
    id: "gls-cod",
    name: "GLS utánvéttel",
    description: "",
    priceWithTax: 1990,
    customFields: {
      requiresAddress: true,
      requiresPickupPoint: false,
      deposit: 0,
      estimatedDeliveryDaysMin: 1,
      estimatedDeliveryDaysMax: 2,
    },
  },
  {
    id: "pickup",
    name: "Személyes átvétel",
    description: "",
    priceWithTax: 0,
    customFields: {
      requiresAddress: false,
      requiresPickupPoint: false,
      deposit: 0,
      estimatedDeliveryDaysMin: null,
      estimatedDeliveryDaysMax: null,
    },
  },
  {
    id: "gls-point",
    name: "GLS CsomagPont / CsomagAutomata",
    description: "",
    priceWithTax: 2500,
    customFields: {
      requiresAddress: false,
      requiresPickupPoint: true,
      deposit: 0,
      estimatedDeliveryDaysMin: 1,
      estimatedDeliveryDaysMax: 2,
    },
  },
];

const INITIAL: BillingValues = {
  sameAsShipping: true,
  fullName: "",
  address: { country: "HU", postalCode: "", city: "", street: "", houseNumber: "" },
};

function renderBilling(method: ShippingQuote): void {
  render(BillingStep, {
    props: {
      locale: "hu",
      initial: INITIAL,
      method,
      error: undefined,
      pending: false,
      onSave: () => {},
      onContinue: () => {},
      onBack: () => {},
    },
  });
}

describe("BillingStep note and toggle per method", () => {
  it("shows the same-as-shipping toggle and no note for an address method", async () => {
    renderBilling(METHODS[0]);

    await screen.findByTestId("billing-same-toggle");
    expect(screen.queryByText(/számlához/)).toBeNull();
  });

  it("words the mandatory-billing note for personal pickup", async () => {
    renderBilling(METHODS[1]);

    const note = await screen.findByText(
      "Személyes átvétel esetén szükségünk van a címedre a számlához."
    );

    expect(screen.queryByTestId("billing-same-toggle")).toBeNull();
    expect(note.textContent).toContain("Személyes átvétel");
  });

  it("words the mandatory-billing note for a parcel-point method", async () => {
    renderBilling(METHODS[2]);

    const note = await screen.findByText(
      "Csomagponti kézbesítés esetén szükségünk van a címedre a számlához."
    );

    expect(screen.queryByTestId("billing-same-toggle")).toBeNull();
    expect(note.textContent).toContain("Csomagponti");
    expect(note.textContent).not.toContain("Személyes átvétel");
  });
});
