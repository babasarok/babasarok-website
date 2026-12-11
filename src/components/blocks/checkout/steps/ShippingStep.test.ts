// @vitest-environment jsdom
// Seam: ShippingStep's card layout and Collapse wiring vs. the selected
// shipping method's requiresAddress flag — the destination country leads the
// card above the method radios, and the address fields expand only for an
// address-gated method.
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/basket/money";
import type { FieldCheck } from "@/lib/basket/readiness";
import type { PickupPoint, ShippingQuote } from "@/lib/basket/schemas";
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

function renderShipping(
  selectedId?: string,
  pickupPoint?: PickupPoint,
  error?: FieldCheck,
  options?: { methods?: ShippingQuote[]; subTotalWithTax?: number }
): ReturnType<typeof render<typeof ShippingStep>> {
  return render(ShippingStep, {
    props: {
      locale: "hu",
      initial: { country: "HU", postalCode: "", city: "", street: "", houseNumber: "" },
      methods: options?.methods ?? METHODS,
      methodsLoaded: true,
      selectedId,
      methodPending: false,
      pending: false,
      currencyCode: "HUF",
      subTotalWithTax: options?.subTotalWithTax ?? 1_000_000,
      pickupPoint,
      error,
      onPickupPoint: () => Promise.resolve({ taken: true, refusal: null }),
      loadPoints: () => Promise.resolve({ ok: true, value: [] }),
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
      subTotalWithTax: 1_000_000,
      pickupPoint: undefined,
      onPickupPoint: () => Promise.resolve({ taken: true, refusal: null }),
      loadPoints: () => Promise.resolve({ ok: true, value: [] }),
      onMethod: () => Promise.resolve(true),
      onSave: () => {},
      onContinue: () => {},
      onBack: () => {},
    });

    expect(street.closest("[aria-hidden='true']")).not.toBeNull();
    expect(form.querySelector("select")?.closest("[aria-hidden='true']")).toBeNull();
  });

  it("replaces the address fields with the pickup-point picker for a point method", async () => {
    const { rerender } = renderShipping("gls-point");

    await screen.findByTestId("pickup-picker");

    expect(screen.getByTestId("pickup-picker").textContent).toContain("Csomagpont kiválasztása");

    const picker = screen.getByTestId("pickup-picker");

    expect(picker.closest("[aria-hidden='true']")).toBeNull();

    const street = screen.queryByLabelText(/^Utca/);

    expect(street?.closest("[aria-hidden='true']")).not.toBeNull();

    // Switching away from the point method visually clears the picker.
    await rerender({
      locale: "hu",
      initial: { country: "HU", postalCode: "", city: "", street: "", houseNumber: "" },
      methods: METHODS,
      methodsLoaded: true,
      selectedId: "gls-cod",
      methodPending: false,
      pending: false,
      currencyCode: "HUF",
      subTotalWithTax: 1_000_000,
      pickupPoint: undefined,
      onPickupPoint: () => Promise.resolve({ taken: true, refusal: null }),
      loadPoints: () => Promise.resolve({ ok: true, value: [] }),
      onMethod: () => Promise.resolve(true),
      onSave: () => {},
      onContinue: () => {},
      onBack: () => {},
    });

    expect(screen.getByTestId("pickup-picker").closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.getByLabelText(/^Utca/).closest("[aria-hidden='true']")).toBeNull();
  });

  it("shows the stored point's summary card when the order carries one", async () => {
    renderShipping("gls-point", {
      id: "1052-NOGROUPGRP01",
      type: "parcel-shop",
      name: "SPAR",
      street: "Váci utca",
      houseNumber: "10",
      houseNumberInfo: null,
      city: "Budapest",
      zipCode: "1052",
      countryCode: "HU",
    });

    const card = await screen.findByTestId("pickup-summary");

    expect(card.textContent).toContain("SPAR");
    expect(card.textContent).toContain("1052 Budapest");
  });

  it("shows the pickup-point alert without opening the address form", async () => {
    renderShipping("gls-point", undefined, {
      field: "pickupPoint",
      message: "blockers.pickupPoint",
    });

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("csomagpont");

    const street = screen.queryByLabelText(/^Utca/);

    expect(street?.closest("[aria-hidden='true']")).not.toBeNull();
  });
});

describe("ShippingStep COD deposit threshold", () => {
  const DEPOSIT_METHODS: ShippingQuote[] = [
    {
      id: "gls-cod",
      name: "GLS utánvéttel",
      description: "",
      priceWithTax: 250_000,
      customFields: {
        requiresAddress: true,
        requiresPickupPoint: false,
        deposit: 600_000,
        estimatedDeliveryDaysMin: 1,
        estimatedDeliveryDaysMax: 2,
      },
    },
    {
      id: "gls-prepaid",
      name: "GLS előre fizetéssel",
      description: "",
      priceWithTax: 199_000,
      customFields: {
        requiresAddress: true,
        requiresPickupPoint: false,
        deposit: 0,
        estimatedDeliveryDaysMin: 1,
        estimatedDeliveryDaysMax: 2,
      },
    },
  ];

  it("disables a COD option and explains the deposit minimum when product total is below deposit", async () => {
    renderShipping(undefined, undefined, undefined, {
      methods: DEPOSIT_METHODS,
      subTotalWithTax: 500_000,
    });

    const codInput = await screen.findByTestId("method-gls-cod");
    const codLabel = codInput.closest("label");

    expect(codInput.hasAttribute("disabled")).toBe(true);
    expect(codLabel?.textContent).toContain(
      `Minimum ${formatMoney(600_000, "HUF")} termékértéktől elérhető`
    );
  });

  it("enables a COD option with no restriction reason when product total meets the deposit", async () => {
    renderShipping(undefined, undefined, undefined, {
      methods: DEPOSIT_METHODS,
      subTotalWithTax: 600_000,
    });

    const codInput = await screen.findByTestId("method-gls-cod");
    const codLabel = codInput.closest("label");

    expect(codInput.hasAttribute("disabled")).toBe(false);
    expect(codLabel?.textContent).not.toContain("termékértéktől elérhető");
  });

  it("keeps prepaid options enabled when product total is below a COD option's deposit", async () => {
    renderShipping(undefined, undefined, undefined, {
      methods: DEPOSIT_METHODS,
      subTotalWithTax: 500_000,
    });

    const prepaidInput = await screen.findByTestId("method-gls-prepaid");
    const prepaidLabel = prepaidInput.closest("label");

    expect(prepaidInput.hasAttribute("disabled")).toBe(false);
    expect(prepaidLabel?.textContent).not.toContain("termékértéktől elérhető");
  });
});

describe("ShippingStep estimated delivery times", () => {
  it("renders the estimated delivery range on options that have one and omits it for personal pickup", async () => {
    const methods: ShippingQuote[] = [
      ...METHODS,
      {
        id: "posta",
        name: "Magyar Posta házhozszállítás",
        description: "",
        priceWithTax: 10_000,
        customFields: {
          requiresAddress: true,
          requiresPickupPoint: false,
          deposit: 0,
          estimatedDeliveryDaysMin: 3,
          estimatedDeliveryDaysMax: 7,
        },
      },
    ];

    renderShipping(undefined, undefined, undefined, { methods });

    const glsLabel = (await screen.findByTestId("method-gls-cod")).closest("label");
    const postaLabel = screen.getByTestId("method-posta").closest("label");
    const pickupLabel = screen.getByTestId("method-pickup").closest("label");

    expect(glsLabel?.textContent).toContain("Becsült szállítási idő: 1–2 munkanap");
    expect(postaLabel?.textContent).toContain("Becsült szállítási idő: 3–7 munkanap");
    expect(pickupLabel?.textContent).not.toContain("Becsült szállítási idő");
  });
});
