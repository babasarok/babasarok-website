import { PUBLIC_VENDURE_API_URL } from "astro:env/client";
import { VENDURE_LANGUAGE_CODE, localeFromPathname } from "@/lib/i18n";
import { waitForStorefrontSelection } from "@/lib/storefront/client";
import type { StorefrontSelection } from "@/lib/storefront/policy";
import { createShopQuery } from "./transport";

const FETCH_TIMEOUT_MS = 5000;

export const CATALOG_LANGUAGE = "hu";

/** The shop-API language for the page being rendered, in the browser or frontmatter. */
export function pageLanguageCode(pathname: string): string {
  return VENDURE_LANGUAGE_CODE[localeFromPathname(pathname)];
}

function requestStorefront(): Promise<StorefrontSelection> {
  if ("document" in globalThis) {
    return waitForStorefrontSelection();
  }

  return Promise.resolve({ storefront: "hu", currency: "HUF" });
}

export const shopQuery = createShopQuery({
  fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
  apiUrl: PUBLIC_VENDURE_API_URL,
  languageCode: CATALOG_LANGUAGE,
  getStorefront: requestStorefront,
});

export const ASSET_BASE = `${PUBLIC_VENDURE_API_URL}/assets/`;
