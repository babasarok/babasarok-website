import { expect, type Page } from "@playwright/test";
import type { Locale } from "@/lib/i18n";
import { LOCALE_STORAGE_KEY } from "@/lib/browser-locale";
import { REGION_DIALOG } from "./tracking-helpers";

/**
 * Seam: the inline language negotiation in Base.astro vs. the browser it runs
 * in — navigator.languages, the stored switcher choice, a full page load and
 * a ClientRouter navigation (ADR 0024).
 */

export async function useBrowserLanguages(page: Page, languages: string[]): Promise<void> {
  await page.addInitScript((list) => {
    Object.defineProperty(Navigator.prototype, "languages", { get: () => list });
  }, languages);
}

export async function useStoredLocale(page: Page, locale: Locale): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [LOCALE_STORAGE_KEY, locale]
  );
}

export async function expectPage(page: Page, path: string, lang: Locale): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname + url.search + url.hash === path);
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
}

export async function clickHeaderLogo(page: Page): Promise<void> {
  await page.locator("#navbar a").first().click();
}

/** Picks a language in the "Language and region" dialog, opening it unless it auto-opened. */
export async function switchLanguage(page: Page, language: RegExp): Promise<void> {
  const dialog = page.getByRole("dialog", { name: REGION_DIALOG });

  try {
    await dialog.waitFor({ state: "visible", timeout: 5000 });
  } catch {
    await page.getByRole("button", { name: REGION_DIALOG }).first().click();
  }

  await dialog.getByRole("link", { name: language }).click();
}
