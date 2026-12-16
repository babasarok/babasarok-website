// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import CancelPendingOrderButton from "./CancelPendingOrderButton.svelte";

import { basket } from "@/lib/basket/basket.svelte";
import { getClientI18n } from "@/lib/i18next-client";

const cancelMock = vi.spyOn(basket, "cancelPending");

beforeAll(async () => {
  await getClientI18n("hu");
});

beforeEach(() => {
  cancelMock.mockReset();

  if (typeof HTMLDialogElement.prototype.showModal !== "function") {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
  }

  if (typeof HTMLDialogElement.prototype.close !== "function") {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
});

afterEach(() => {
  cleanup();
});

describe("CancelPendingOrderButton", () => {
  it("asks for confirmation naming the order code and cancels on confirm", async () => {
    cancelMock.mockResolvedValue({ ok: true, value: true });
    const onCancelled = vi.fn();

    render(CancelPendingOrderButton, {
      props: { locale: "hu", orderCode: "ABC123", onCancelled },
    });

    await fireEvent.click(await screen.findByTestId("cancel-pending-order-trigger"));

    const dialog = screen.getByTestId("cancel-pending-order-dialog");
    expect(dialog.textContent).toContain("ABC123");
    expect(cancelMock).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByTestId("cancel-pending-order-confirm"));

    await waitFor(() => {
      expect(cancelMock).toHaveBeenCalledWith("ABC123");
    });
    expect(onCancelled).toHaveBeenCalledTimes(1);
  });

  it("shows an error without closing when cancellation fails", async () => {
    cancelMock.mockResolvedValue({
      ok: false,
      failure: { reason: "errors.network", detail: "boom" },
    });
    const onCancelled = vi.fn();

    render(CancelPendingOrderButton, {
      props: { locale: "hu", orderCode: "ABC123", onCancelled },
    });

    await fireEvent.click(await screen.findByTestId("cancel-pending-order-trigger"));
    await fireEvent.click(screen.getByTestId("cancel-pending-order-confirm"));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "A rendelés törlése most nem sikerült"
      );
    });
    expect(onCancelled).not.toHaveBeenCalled();
  });
});
