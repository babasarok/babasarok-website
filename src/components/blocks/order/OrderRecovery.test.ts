// @vitest-environment jsdom
/**
 * Seam: the recovery form vs. the generic-by-contract mutation — the page
 * always answers the same way whatever the backend matched, and never
 * reveals whether the email and code pair exists.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import OrderRecovery from "./OrderRecovery.svelte";

import { getClientI18n } from "@/lib/i18next-client";
import { replaceUrl } from "@/lib/history";
import { ordersApi } from "@/lib/orders/client.svelte";

const linkMock = vi.spyOn(ordersApi, "requestCustomerOrderLink");

beforeAll(async () => {
  // i18next's init stalls under fake timers — pre-warm with real ones (cached).
  await getClientI18n("hu");
});

afterEach(() => {
  cleanup();
  replaceUrl("/orders");
});

async function submit(email: string, code: string): Promise<void> {
  await fireEvent.input(await screen.findByLabelText(/^Email cím/), {
    target: { value: email },
  });
  await fireEvent.input(screen.getByLabelText(/^Rendelésszám/), { target: { value: code } });
  await fireEvent.click(screen.getByTestId("order-recovery-submit"));
}

describe("OrderRecovery", () => {
  it("submits the trimmed email and code and shows the generic confirmation", async () => {
    linkMock.mockResolvedValue({ ok: true, value: true });

    render(OrderRecovery, { props: { locale: "hu", supportEmail: null } });
    await submit("  buyer@example.com  ", " ABC123 ");

    await waitFor(() => {
      expect(linkMock).toHaveBeenCalledWith("buyer@example.com", "ABC123");
    });
    await waitFor(() => {
      expect(screen.getByText("Elküldtük a linket")).toBeDefined();
    });
  });

  it("answers the same generic confirmation when the pair matches nothing", async () => {
    // The mutation returns true either way — the page must not branch on it.
    linkMock.mockResolvedValue({ ok: true, value: true });

    render(OrderRecovery, { props: { locale: "hu", supportEmail: null } });
    await submit("stranger@example.com", "UNKNOWN");

    await waitFor(() => {
      expect(screen.getByText("Elküldtük a linket")).toBeDefined();
    });
  });

  it("shows the retry error when the request fails, without confirming", async () => {
    linkMock.mockResolvedValue({
      ok: false,
      failure: { reason: "errors.network", detail: "boom" },
    });

    render(OrderRecovery, { props: { locale: "hu", supportEmail: null } });
    await submit("buyer@example.com", "ABC123");

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("A kérés most nem sikerült");
    });
    expect(screen.queryByText("Elküldtük a linket")).toBeNull();
  });

  it("prefills the order code when opened with ?code= from an order page", async () => {
    replaceUrl("/orders?code=ABC123");
    linkMock.mockResolvedValue({ ok: true, value: true });

    render(OrderRecovery, { props: { locale: "hu", supportEmail: null } });

    const codeInput = await screen.findByLabelText(/^Rendelésszám/);
    expect(codeInput).toBeInstanceOf(HTMLInputElement);

    if (codeInput instanceof HTMLInputElement) {
      expect(codeInput.value).toBe("ABC123");
    }

    await fireEvent.input(screen.getByLabelText(/^Email cím/), {
      target: { value: "buyer@example.com" },
    });
    await fireEvent.click(screen.getByTestId("order-recovery-submit"));

    await waitFor(() => {
      expect(linkMock).toHaveBeenCalledWith("buyer@example.com", "ABC123");
    });
  });
});
