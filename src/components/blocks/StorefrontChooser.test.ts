// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StorefrontState } from "@/lib/storefront/policy";

const storefrontClient = vi.hoisted(() => {
  let current: StorefrontState = { status: "unavailable" };
  const listeners = new Set<(value: StorefrontState) => void>();

  return {
    chooseStorefront: vi.fn(),
    getStorefront: vi.fn(() => Promise.resolve(null)),
    state: {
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

        return () => listeners.delete(listener);
      },
    },
  };
});

vi.mock("@/lib/storefront/client", () => ({
  chooseStorefront: storefrontClient.chooseStorefront,
  getStorefront: storefrontClient.getStorefront,
  storefrontState: storefrontClient.state,
}));

import StorefrontChooser from "./StorefrontChooser.svelte";

afterEach(() => {
  cleanup();
  storefrontClient.state.set({ status: "unavailable" });
  storefrontClient.chooseStorefront.mockClear();
});

describe("storefront chooser", () => {
  it("offers the two storefronts while selection is unavailable", async () => {
    render(StorefrontChooser, { props: { locale: "en" } });

    await fireEvent.click(screen.getByRole("button", { name: "Europe (€)" }));

    expect(storefrontClient.chooseStorefront).toHaveBeenCalledWith("eur");
  });

  it("stays hidden once a storefront is ready", () => {
    storefrontClient.state.set({
      status: "ready",
      selection: { storefront: "hu", currency: "HUF" },
    });
    render(StorefrontChooser, { props: { locale: "hu" } });

    expect(screen.queryByRole("button", { name: "Magyarország (Ft)" })).toBeNull();
  });
});
