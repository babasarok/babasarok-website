// @vitest-environment jsdom
/**
 * Seam: the URL's capability tokens vs. the server-side access model —
 * the emailed `?t=` token exchanges for the order-scoped cookie (and leaves
 * the address), while the old payment-link `?token=` only ever powers the
 * payment surface, never the order view (docs/specs/customer-order-page.md).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import OrderPage from "./OrderPage.svelte";

import { basket } from "@/lib/basket/basket.svelte";
import { getClientI18n } from "@/lib/i18next-client";
import { ordersApi } from "@/lib/orders/client.svelte";
import { CustomerOrderSchema } from "@/lib/orders/schemas";
import { replaceUrl } from "@/lib/history";

const orderMock = vi.spyOn(ordersApi, "customerOrder");
const exchangeMock = vi.spyOn(ordersApi, "exchangeCustomerOrderToken");
const statusMock = vi.spyOn(basket.api, "barionPaymentStatus");
const transferMock = vi.spyOn(basket.api, "bankTransferInstructions");

const order = CustomerOrderSchema.parse({
  code: "ABC123",
  state: "ArrangingPayment",
  currencyCode: "HUF",
  createdAt: "2026-12-13T10:00:00.000Z",
  paymentArrangement: "full",
  outstandingAmount: 13_500,
  codRemainderAmount: null,
  totals: { subTotal: 11_000, shipping: 2500, totalWithTax: 13_500, depositAmount: null },
  lines: [
    {
      id: "1",
      productName: "E2E Párna",
      productSlug: "e2e-parna",
      quantity: 1,
      unitPriceWithTax: 11_000,
      linePriceWithTax: 11_000,
      selections: "50x50",
    },
  ],
  payments: [],
  delivery: null,
  billing: null,
  updates: [],
  paymentOptions: [{ method: "barion", amount: 13_500 }],
});

function viewOf(orderValue: unknown): Promise<{ ok: true; value: typeof order }> {
  return Promise.resolve({ ok: true, value: CustomerOrderSchema.parse(orderValue) });
}

/** Intl money formatting uses non-breaking spaces; the assertions compare words. */
function textOf(element: Element): string {
  return element.textContent.replaceAll(/[\s\u00A0\u202F]/g, " ");
}

function open(path: string): void {
  replaceUrl(path);
}

beforeAll(async () => {
  // i18next's init stalls under fake timers — pre-warm with real ones (cached).
  await getClientI18n("hu");
});

beforeEach(() => {
  orderMock.mockReset();
  exchangeMock.mockReset();
  statusMock.mockReset();
  transferMock.mockReset();
  open("/hu/orders/ABC123");
});

afterEach(() => {
  cleanup();
});

describe("OrderPage's access flow", () => {
  it("exchanges the emailed ?t= token, strips it from the address and renders the order", async () => {
    exchangeMock.mockImplementation(() => viewOf(order));
    open("/hu/orders/ABC123?t=tok1");

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(exchangeMock).toHaveBeenCalledWith("ABC123", "tok1");
    });
    await waitFor(() => {
      expect(screen.getByTestId("order-page-code").textContent).toContain("ABC123");
    });
    expect(globalThis.location.search).toBe("");
    expect(orderMock).not.toHaveBeenCalled();
  });

  it("renders the refusal view when the token is invalid, without calling the view", async () => {
    exchangeMock.mockResolvedValue({ ok: true, value: null });
    open("/hu/orders/ABC123?t=tok1");

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-unauthorized")).toBeDefined();
    });
    expect(screen.getByTestId("order-recovery-link")).toBeDefined();
    expect(orderMock).not.toHaveBeenCalled();
  });

  it("opens the placing session's order without any token", async () => {
    orderMock.mockImplementation(() => viewOf(order));

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-page-code").textContent).toContain("ABC123");
    });
  });

  it("renders the generic refusal view for a stranger's code, offering the recovery form", async () => {
    orderMock.mockResolvedValue({ ok: true, value: null });

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-unauthorized")).toBeDefined();
    });
    expect(screen.getByTestId("order-recovery-link").getAttribute("href")).toBe(
      "/hu/orders?code=ABC123"
    );
  });

  it("falls back to the payment card for an old payment-link token, never the order view", async () => {
    orderMock.mockResolvedValue({ ok: true, value: null });
    statusMock.mockResolvedValue({
      ok: true,
      value: { paymentId: "p1", status: "Failed", currencyCode: "HUF", bankTransfer: true },
    });
    open("/hu/orders/ABC123?token=pay1");

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("confirmation-retry")).toBeDefined();
    });
    expect(screen.getByTestId("confirmation-switch")).toBeDefined();
    expect(screen.queryByTestId("order-view")).toBeNull();
    expect(orderMock).toHaveBeenCalledTimes(1);
  });

  it("shows the network-error state when the API fails", async () => {
    orderMock.mockResolvedValue({
      ok: false,
      failure: { reason: "errors.network", detail: "boom" },
    });

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-error")).toBeDefined();
    });
  });
});

describe("OrderPage's rendered order", () => {
  it("renders the payment actions the server derives, the lines and the totals", async () => {
    orderMock.mockImplementation(() => viewOf(order));

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-payment-options")).toBeDefined();
    });
    expect(screen.getByTestId("order-pay-barion")).toBeDefined();
    expect(textOf(screen.getByTestId("order-total"))).toContain("13 500 Ft");
    expect(screen.getByText("E2E Párna")).toBeDefined();
  });

  it("renders the status banner when the gateway redirect brought a payment id", async () => {
    orderMock.mockImplementation(() => viewOf(order));
    statusMock.mockResolvedValue({
      ok: true,
      value: { paymentId: "p1", status: "Succeeded", currencyCode: "HUF", bankTransfer: null },
    });
    open("/hu/orders/ABC123?paymentId=p1");

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("payment-banner")).toBeDefined();
    });
    await waitFor(() => {
      expect(screen.getByText("A fizetés sikeres!")).toBeDefined();
    });
    expect(statusMock).toHaveBeenCalledWith("ABC123", undefined);
  });

  it("names the courier's collection on a COD order without payment actions", async () => {
    const cod = CustomerOrderSchema.parse({
      ...order,
      state: "DepositPaid",
      paymentOptions: [],
      codRemainderAmount: 7500,
    });
    orderMock.mockImplementation(() => viewOf(cod));

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-cod-note")).toBeDefined();
    });
    expect(textOf(screen.getByTestId("order-cod-note"))).toContain("7500 Ft");
    expect(screen.queryByTestId("order-pay-barion")).toBeNull();
  });

  it("renders the updates feed with the dictionary's wording and the tracking link", async () => {
    const updated = CustomerOrderSchema.parse({
      ...order,
      updates: [
        {
          date: "2026-12-13T10:00:00.000Z",
          kind: "state",
          messageCode: "state.ArrangingPayment",
          messageArgs: null,
          trackingUrl: null,
        },
        {
          date: "2026-12-13T11:00:00.000Z",
          kind: "shipping",
          messageCode: "UNKNOWN_FUTURE_CODE",
          messageArgs: null,
          trackingUrl: "https://gls-group.eu/track/123",
        },
      ],
    });
    orderMock.mockImplementation(() => viewOf(updated));

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-updates")).toBeDefined();
    });
    const entries = screen.getAllByTestId("order-update");
    expect(entries).toHaveLength(2);
    expect(entries[0].textContent).toContain("A rendelés beérkezett, fizetésre vár.");
    expect(entries[1].textContent).toContain("A rendelés frissült.");
    expect(entries[1].querySelector("a")).not.toBeNull();
  });

  it("leads with bank transfer details and demotes Barion to an alternative when transfer instructions exist", async () => {
    const transferOrder = CustomerOrderSchema.parse({
      ...order,
      paymentOptions: [
        { method: "barion", amount: 13_500 },
        { method: "bank-transfer", amount: 13_500 },
      ],
    });
    orderMock.mockImplementation(() => viewOf(transferOrder));
    transferMock.mockResolvedValue({
      ok: true,
      value: {
        beneficiary: "Babasarok Kft.",
        accountNumber: "11773016-11111018",
        iban: "HU42117730161111101800000000",
        swift: null,
        reference: "D-2026-001",
        amount: 13_500,
        currencyCode: "HUF",
        deadline: "2026-12-20",
      },
    });

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("transfer-details")).toBeDefined();
    });
    const transferDetails = screen.getByTestId("transfer-details");
    const alternative = screen.getByTestId("order-barion-alternative");
    const barionButton = screen.getByTestId("order-pay-barion");

    expect(
      transferDetails.compareDocumentPosition(alternative) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeGreaterThan(0);
    expect(alternative.contains(barionButton)).toBe(true);
    expect(barionButton.textContent).toContain("Fizetés bankkártyával (Barion)");
    const statusCard = screen.getByTestId("order-status-card");
    expect(statusCard.className).toContain("bg-success-50");
    expect(statusCard.textContent).toContain("Rendelésedet rögzítettük — átutalásra vár");
  });

  it("shows the deposit due now rather than the full COD total in the payment card", async () => {
    const codDeposit = CustomerOrderSchema.parse({
      ...order,
      paymentArrangement: "deposit",
      outstandingAmount: 14_500,
      codRemainderAmount: 14_500,
      totals: { subTotal: 11_000, shipping: 3500, totalWithTax: 14_500, depositAmount: 6000 },
      paymentOptions: [{ method: "barion", amount: 6000 }],
    });
    orderMock.mockImplementation(() => viewOf(codDeposit));

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-payment-options")).toBeDefined();
    });
    const paymentSection = textOf(screen.getByTestId("order-payment-options"));
    expect(paymentSection).toContain("6000 Ft");
    expect(paymentSection).not.toContain("14 500 Ft");
  });

  it("refreshes the order view when the same pending order is cancelled from the basket", async () => {
    const cancelled = CustomerOrderSchema.parse({
      ...order,
      state: "Cancelled",
      outstandingAmount: 0,
      paymentOptions: [],
    });
    const cancelMock = vi
      .spyOn(basket.api, "cancelPendingBarionOrder")
      .mockResolvedValue({ ok: true, value: true });
    orderMock
      .mockImplementationOnce(() => viewOf(order))
      .mockImplementationOnce(() => viewOf(cancelled));

    render(OrderPage, { props: { locale: "hu", code: "ABC123", supportEmail: null } });

    await waitFor(() => {
      expect(screen.getByTestId("order-payment-options")).toBeDefined();
    });

    await basket.cancelPending("ABC123");

    await waitFor(() => {
      expect(screen.queryByTestId("order-payment-options")).toBeNull();
    });
    expect(textOf(screen.getByTestId("order-status-card"))).toContain("Törölve");

    cancelMock.mockRestore();
    basket.cancelledOrderCode = null;
  });
});
