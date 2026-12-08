// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorefrontState } from "@/lib/storefront/policy";

const storefrontClient = vi.hoisted(() => {
  let current: StorefrontState = {
    status: "ready",
    selection: { storefront: "hu", currency: "HUF", token: "babasarok-hu" },
  };
  const listeners = new Set<(value: StorefrontState) => void>();

  return {
    chooseStorefront: vi.fn(() => Promise.resolve()),
    getStorefront: vi.fn(() =>
      Promise.resolve(current.status === "ready" ? current.selection : null)
    ),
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

        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
});

vi.mock("@/lib/storefront/client", () => ({
  chooseStorefront: storefrontClient.chooseStorefront,
  getStorefront: storefrontClient.getStorefront,
  storefrontState: storefrontClient.state,
}));

import LanguageDialog from "./LanguageDialog.svelte";

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  storefrontClient.state.set({
    status: "ready",
    selection: { storefront: "hu", currency: "HUF", token: "babasarok-hu" },
  });
  storefrontClient.chooseStorefront.mockClear();
  storefrontClient.getStorefront.mockClear();
});

afterEach(cleanup);

describe("LanguageDialog region selection", () => {
  it("marks Hungary as current and lists Slovakia as an alternative", async () => {
    render(LanguageDialog, { props: { pathname: "/", locale: "en" } });

    await screen.findByText("Region");

    expect(screen.getByText("Hungary (Ft)").closest('[aria-current="true"]')).not.toBeNull();
    expect(screen.getByText("Slovakia (€)").closest("button")).not.toBeNull();
  });

  it("passes the selected alternative to chooseStorefront", async () => {
    render(LanguageDialog, { props: { pathname: "/", locale: "en" } });
    await screen.findByText("Slovakia (€)");

    await fireEvent.click(screen.getByText("Slovakia (€)"));

    expect(storefrontClient.chooseStorefront).toHaveBeenCalledWith("eur");
  });

  it("opens automatically when no storefront is available", async () => {
    storefrontClient.state.set({ status: "unavailable" });
    render(LanguageDialog, { props: { pathname: "/", locale: "en" } });

    const dialog = await screen.findByRole("dialog", { name: "Language and region" });

    expect(dialog.hasAttribute("open")).toBe(true);
    expect(storefrontClient.getStorefront).toHaveBeenCalledOnce();
  });
});
