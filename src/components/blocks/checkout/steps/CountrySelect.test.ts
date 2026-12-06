// @vitest-environment jsdom
// Seam: the checkout's country field is display-only — the storefront decides
// the country, but the form must still submit it (a disabled control doesn't).
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorefrontState } from "@/lib/storefront/policy";

const storefrontState = vi.hoisted(() => {
  let current: StorefrontState = {
    status: "ready",
    selection: { storefront: "eur", currency: "EUR", token: "token" },
  };
  const listeners = new Set<(value: StorefrontState) => void>();

  return {
    get: () => current,
    set: (value: StorefrontState) => {
      current = value;

      for (const listener of listeners) {
        listener(value);
      }
    },
    subscribe: (listener: (value: StorefrontState) => void) => {
      listeners.add(listener);
      listener(current);

      return () => {
        listeners.delete(listener);
      };
    },
  };
});

vi.mock("@/lib/storefront/client", () => ({
  storefrontState,
}));

import CountrySelect from "./CountrySelect.svelte";

beforeEach(() => {
  storefrontState.set({
    status: "ready",
    selection: { storefront: "eur", currency: "EUR", token: "token" },
  });
});

afterEach(cleanup);

function hiddenCountry(container: HTMLElement): Element | null {
  return container.querySelector('input[type="hidden"][name="country"]');
}

describe("CountrySelect display-only country", () => {
  it("shows the storefront's delivery country in a disabled select", async () => {
    render(CountrySelect, {
      props: { locale: "en", idPrefix: "shipping", initial: "HU" },
    });

    const select = await screen.findByLabelText("Country *");

    expect(select.hasAttribute("disabled")).toBe(true);
    expect(select).toHaveProperty("value", "SK");
    expect(screen.getByText("Slovakia")).not.toBeNull();
  });

  it("keeps the country in the form data", async () => {
    const { container } = render(CountrySelect, {
      props: { locale: "en", idPrefix: "shipping", initial: "HU" },
    });

    await screen.findByLabelText("Country *");

    expect(hiddenCountry(container)).toHaveProperty("value", "SK");
  });

  it("falls back to the initial country before the storefront resolves", async () => {
    storefrontState.set({ status: "loading" });

    const { container } = render(CountrySelect, {
      props: { locale: "en", idPrefix: "shipping", initial: "HU" },
    });

    await screen.findByLabelText("Country *");

    expect(hiddenCountry(container)).toHaveProperty("value", "HU");
  });
});
