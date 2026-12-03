import { atom } from "nanostores";
import { describe, expect, it, vi } from "vitest";
import type { Catalog } from "./index";
import { createCatalogStore, type CatalogStoreDeps } from "./store";
import type { StorefrontState } from "@/lib/storefront/policy";

function catalogNamed(name: string): Catalog {
  return {
    products: [],
    materials: [],
    threadColors: [],
    groups: [{ id: name, kind: "set", label: name, discount: null, productIds: [] }],
  };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("storefront catalog keying", () => {
  it("loads and caches separate resources for storefront and locale", async () => {
    const storefront = atom<StorefrontState>({
      status: "ready",
      selection: { storefront: "hu", currency: "HUF" },
    });
    const loadCatalog = vi.fn<CatalogStoreDeps["loadCatalog"]>((market, locale) =>
      Promise.resolve(catalogNamed(`${market}:${locale}`))
    );
    const store = createCatalogStore({
      storefront,
      loadCatalog,
      loadProduct: vi.fn<CatalogStoreDeps["loadProduct"]>(() => Promise.resolve(null)),
      now: () => 0,
      onError: vi.fn(),
    });
    const catalog = store.catalog("hu");

    await settle();
    expect(catalog.get()).toEqual({ status: "ready", value: catalogNamed("hu:hu") });

    storefront.set({
      status: "ready",
      selection: { storefront: "eur", currency: "EUR", token: "eur-channel-token" },
    });

    await settle();
    expect(catalog.get()).toEqual({ status: "ready", value: catalogNamed("eur:hu") });
    expect(loadCatalog.mock.calls).toEqual([
      ["hu", "hu"],
      ["eur", "hu"],
    ]);

    storefront.set({
      status: "ready",
      selection: { storefront: "hu", currency: "HUF" },
    });

    expect(catalog.get()).toEqual({ status: "ready", value: catalogNamed("hu:hu") });
    expect(loadCatalog).toHaveBeenCalledTimes(2);
  });

  it("keeps catalog data loading without making a request while unavailable", async () => {
    const storefront = atom<StorefrontState>({ status: "unavailable" });
    const loadCatalog = vi.fn<CatalogStoreDeps["loadCatalog"]>(() =>
      Promise.resolve(catalogNamed("selected"))
    );
    const store = createCatalogStore({
      storefront,
      loadCatalog,
      loadProduct: vi.fn<CatalogStoreDeps["loadProduct"]>(() => Promise.resolve(null)),
      now: () => 0,
      onError: vi.fn(),
    });
    const catalog = store.catalog("hu");

    await settle();

    expect(catalog.get()).toEqual({ status: "loading" });
    expect(loadCatalog).not.toHaveBeenCalled();
  });
});
