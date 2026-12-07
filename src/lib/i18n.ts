import { LANGUAGES } from "@babasarok/languages";

export const locales = LANGUAGES;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

export const OG_LOCALE = {
  hu: "hu_HU",
  en: "en_GB",
  sk: "sk_SK",
} as const satisfies Record<Locale, string>;

/** The BCP 47 tag dates and numbers are formatted with. */
export const INTL_LOCALE = {
  hu: "hu-HU",
  en: "en-GB",
  sk: "sk-SK",
} as const satisfies Record<Locale, string>;

/** The sitemap's hreflang per locale (ADR 0024): bare URLs are en, prefixed ones their region-tagged locale. */
export const HREFLANG = {
  hu: "hu-HU",
  en: "en",
  sk: "sk-SK",
} as const satisfies Record<Locale, string>;

export const VENDURE_LANGUAGE_CODE = {
  hu: "hu",
  en: "en",
  sk: "sk",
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
 * The canonical URL path of a page (ADR 0024): the bare path is the English
 * canonical, so /en/ pages — live duplicates of the default locale — point at
 * their bare URL, while /hu/ paths are their own canonical.
 */
export function canonicalPath(pathname: string): string {
  return localePrefixOf(pathname) === defaultLocale ? withoutLocalePrefix(pathname) : pathname;
}

/** The first of the visitor's languages (most preferred first) that the site speaks. */
export function firstMatchingLocale(languages: readonly string[]): Locale | undefined {
  return languages.map((language) => language.toLowerCase().split("-")[0]).find(isLocale);
}

/**
 * Where a visitor is sent (ADR 0024): bare URLs are the English canonical, so a
 * non-default preference moves to the prefixed twin; prefixed URLs are
 * authoritative.
 */
export function negotiatedUrl(url: URL, preferred: Locale | undefined): URL | undefined {
  if (preferred === undefined || preferred === defaultLocale) {
    return undefined;
  }

  if (localePrefixOf(url.pathname) !== undefined) {
    return undefined;
  }

  return new URL(`${localizedPath(url.pathname, preferred)}${url.search}${url.hash}`, url);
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
