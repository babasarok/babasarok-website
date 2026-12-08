import { describe, expect, it, vi } from "vitest";
import { HU_SELECTION } from "@/lib/storefront/policy";
import { createStorefrontClient } from "./client";

describe("storefront client", () => {
  it("memoizes a parsed endpoint response", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json(HU_SELECTION))
    );
    const client = createStorefrontClient({
      fetch,
      writeOverrideCookie: vi.fn(),
    });

    await Promise.all([client.resolve(), client.resolve()]);

    expect(fetch).toHaveBeenCalledOnce();
    expect(client.state.get()).toEqual({
      status: "ready",
      selection: HU_SELECTION,
    });
  });

  it("shows unavailable and refetches after an allow-listed choice", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ storefront: null }))
      .mockResolvedValueOnce(
        Response.json({ storefront: "eur", currency: "EUR", token: "eur-channel-token" })
      );
    const writeOverrideCookie = vi.fn();
    const client = createStorefrontClient({
      fetch,
      writeOverrideCookie,
    });

    await client.resolve();

    expect(client.state.get()).toEqual({ status: "unavailable" });
    await client.chooseStorefront("eur");

    expect(writeOverrideCookie).toHaveBeenCalledWith("eur");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(client.state.get()).toEqual({
      status: "ready",
      selection: { storefront: "eur", currency: "EUR", token: "eur-channel-token" },
    });
  });

  it("keeps request callers waiting until a storefront is chosen", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ storefront: null }))
      .mockResolvedValueOnce(Response.json(HU_SELECTION));
    const client = createStorefrontClient({
      fetch,
      writeOverrideCookie: vi.fn(),
    });

    await client.resolve();
    const waiting = client.waitForSelection();

    await client.chooseStorefront("hu");

    await expect(waiting).resolves.toEqual(HU_SELECTION);
  });
});
