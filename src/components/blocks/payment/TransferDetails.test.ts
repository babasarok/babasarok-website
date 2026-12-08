// @vitest-environment jsdom
/**
 * Seam: the transfer panel's polling wiring vs. the bank-transfer
 * instructions API — the first load rarely carries the reference (the
 * díjbekérő issues seconds after placement), so the panel must re-fetch on
 * its interval until the number arrives, then stop.
 */
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import TransferDetails from "./TransferDetails.svelte";

import { basket } from "@/lib/basket/basket.svelte";
import { getClientI18n } from "@/lib/i18next-client";
import { TransferInstructionsSchema } from "@/lib/basket/transfer";

const fetchMock = vi.spyOn(basket.api, "bankTransferInstructions");

const instructions = TransferInstructionsSchema.parse({
  beneficiary: "Koncsolné Halmi Noémi Mária",
  accountNumber: "10300002-10714839-49010016",
  iban: null,
  swift: null,
  amount: 52_700,
  currencyCode: "HUF",
  reference: null,
  deadline: "2026-12-10",
});

function withReference(
  reference: string | null
): Promise<{ ok: true; value: typeof instructions }> {
  return Promise.resolve({ ok: true, value: { ...instructions, reference } });
}

beforeAll(async () => {
  // i18next's init stalls under fake timers — pre-warm with real ones (cached).
  await getClientI18n("hu");
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("TransferDetails's reference value", () => {
  it("polls until the díjbekérő's number arrives, then shows it and stops", async () => {
    fetchMock
      .mockImplementationOnce(() => withReference(null))
      .mockImplementationOnce(() => withReference(null))
      .mockImplementation(() => withReference("D-BABW-46"));

    render(TransferDetails, { props: { locale: "hu", orderCode: "ABC123" } });

    await vi.advanceTimersByTimeAsync(3000);
    expect(screen.getByTestId("transfer-details")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    expect(screen.getByText("D-BABW-46")).not.toBeNull();

    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("switches the value to the email wording when the poll runs out", async () => {
    fetchMock.mockImplementation(() => withReference(null));

    render(TransferDetails, { props: { locale: "hu", orderCode: "ABC123" } });

    await vi.advanceTimersByTimeAsync(15_000);

    expect(
      await screen.findByText("A díjbekérő számát a díjbekérőt küldő e-mailben kapod meg.")
    ).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
