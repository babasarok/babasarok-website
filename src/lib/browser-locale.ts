import { z } from "zod";
import { firstMatchingLocale, locales, type Locale } from "@/lib/i18n";

export const LOCALE_STORAGE_KEY = "i18nextLng";

const storedLocaleSchema = z.enum(locales);

export function persistLocale(locale: Locale): void {
  globalThis.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
}

/** The switcher's stored choice, else the browser's first matching language. */
export function preferredLocale(): Locale | undefined {
  const stored = storedLocaleSchema.safeParse(globalThis.localStorage.getItem(LOCALE_STORAGE_KEY));

  if (stored.success) {
    return stored.data;
  }

  return firstMatchingLocale(globalThis.navigator.languages);
}
