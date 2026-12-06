export const locales = ["hu", "en"] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

export const OG_LOCALE = {
  hu: "hu_HU",
  en: "en_GB",
} as const satisfies Record<Locale, string>;

export const VENDURE_LANGUAGE_CODE = {
  hu: "hu",
  en: "en",
} as const satisfies Record<Locale, string>;

export function isLocale(value: string): value is Locale {
  const candidates: readonly string[] = locales;
  return candidates.includes(value);
}

/** The leading locale segment of a site path, if any (`/hu/blog/x` → "hu"). */
export function localePrefixOf(pathname: string): Locale | undefined {
  const segment = pathname.split("/")[1];
  return isLocale(segment) ? segment : undefined;
}

export function localeFromPathname(pathname: string): Locale {
  return localePrefixOf(pathname) ?? defaultLocale;
}

function withoutLocalePrefix(pathname: string): string {
  const prefix = localePrefixOf(pathname);
  return prefix === undefined ? pathname : pathname.slice(prefix.length + 1);
}

export function localizedPath(pathname: string, target: Locale): string {
  const rest = withoutLocalePrefix(pathname);
  return target === defaultLocale ? rest : `/${target}${rest}`;
}

/**
 * The page URL a human is sent to (ADR 0024): the always-prefixed twin of
 * `localizedPath` — English pages live at `/en/…` for visitors while the bare
 * URL serves the prerendered English page to crawlers.
 */
export function pagePath(pathname: string, target: Locale): string {
  return `/${target}${withoutLocalePrefix(pathname)}`;
}

/**
 * The canonical URL path of a page (ADR 0024): the bare path is the English
 * canonical, so /en/ pages — live duplicates of the default locale — point at
 * their bare URL, while /hu/ paths are their own canonical.
 */
export function canonicalPath(pathname: string): string {
  return localePrefixOf(pathname) === defaultLocale
    ? withoutLocalePrefix(pathname)
    : pathname;
}

/**
 * First-visit language negotiation: the bare front door redirects once to the
 * visitor's stored or browser-detected preference — English to `/en/…`,
 * Hungarian to `/hu/…` — while the bare URL keeps serving the prerendered
 * English page to crawlers; the URL is authoritative everywhere else (deep
 * links, /hu/, /en/, the switcher).
 */
export function frontDoorRedirect(
  pathname: string,
  preferred: Locale | undefined
): Locale | undefined {
  if (!preferred || pathname !== "/") {
    return undefined;
  }
  return preferred;
}

/**
 * Content-entry ids carry the locale as their first path segment
 * (`src/content/<collection>/<locale>/…`, ADR 0015 decision 4); an id without
 * a locale prefix belongs to the default locale (e.g. blog posts created at
 * the collection root by the Tina editor).
 */
export function localeFromEntryId(entryId: string): Locale {
  const [head] = entryId.split("/");
  return locales.find((locale) => locale === head) ?? defaultLocale;
}

export function entryIdForLocale(locale: Locale, name: string): string {
  return `${locale}/${name}`;
}

export function entrySlugFromId(entryId: string): string {
  const [head] = entryId.split("/");
  const headLocale = locales.find((locale) => locale === head);
  return headLocale ? entryId.slice(headLocale.length + 1) : entryId;
}
