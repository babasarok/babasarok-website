import { describe, expect, it } from "vitest";
import {
  canonicalPath,
  defaultLocale,
  entryIdForLocale,
  entrySlugFromId,
  frontDoorRedirect,
  localeFromEntryId,
  localeFromPathname,
  localizedPath,
  locales,
  pagePath,
  type Locale,
} from "./i18n";

describe("localeFromPathname", () => {
  it.each([
    ["/", defaultLocale],
    ["/product/babafeszek/", defaultLocale],
    ["/hu/", "hu"],
    ["/hu/product/babafeszek/", "hu"],
    ["/en/", "en"],
    ["/en/product/babafeszek/", "en"],
    ["/english/", defaultLocale],
    ["/hu/hu/", "hu"],
  ])("derives %s → %s", (pathname, expected) => {
    expect(localeFromPathname(pathname)).toBe(expected);
  });

  it("covers every locale declared in the locales array", () => {
    for (const locale of locales) {
      expect(localeFromPathname(`/${locale}/`)).toBe(locale);
    }
  });
});

describe("frontDoorRedirect", () => {
  const cases = [
    { pathname: "/", preferred: undefined, expected: undefined },
    { pathname: "/", preferred: "hu", expected: "hu" },
    { pathname: "/", preferred: "en", expected: "en" },
    { pathname: "/hu/", preferred: "en", expected: undefined },
    { pathname: "/hu/", preferred: "hu", expected: undefined },
    { pathname: "/blog/first-post/", preferred: "hu", expected: undefined },
  ] satisfies Array<{
    pathname: string;
    preferred?: Locale | undefined;
    expected?: Locale | undefined;
  }>;

  for (const { pathname, preferred, expected } of cases) {
    it(`${pathname} with preference ${preferred ?? "none"} → ${expected ?? "stay"}`, () => {
      expect(frontDoorRedirect(pathname, preferred)).toBe(expected);
    });
  }
});

describe("localizedPath", () => {
  const cases = [
    { pathname: "/", target: "hu", expected: "/hu/" },
    { pathname: "/contact/", target: "hu", expected: "/hu/contact/" },
    { pathname: "/blog/first-post/", target: "hu", expected: "/hu/blog/first-post/" },
    { pathname: "/hu/blog/first-post/", target: "en", expected: "/blog/first-post/" },
    { pathname: "/en/blog/first-post/", target: "hu", expected: "/hu/blog/first-post/" },
    { pathname: "/hu/", target: "en", expected: "/" },
    { pathname: "/en/contact/", target: "en", expected: "/contact/" },
    { pathname: "/hu/contact/", target: "hu", expected: "/hu/contact/" },
    { pathname: "/contact/", target: "en", expected: "/contact/" },
  ] satisfies Array<{ pathname: string; target: Locale; expected: string }>;

  for (const { pathname, target, expected } of cases) {
    it(`maps ${pathname} → ${target} as ${expected}`, () => {
      expect(localizedPath(pathname, target)).toBe(expected);
    });
  }
});

describe("pagePath", () => {
  // Seam: the URL a human is sent to vs. the canonical URL search engines
  // index — the bare path is the English canonical (ADR 0024), so the front
  // door's redirect targets are always locale-prefixed while links and
  // canonicals resolve to the bare URL.
  const cases = [
    { pathname: "/", target: "en", expected: "/en/" },
    { pathname: "/", target: "hu", expected: "/hu/" },
    { pathname: "/blog/first-post/", target: "hu", expected: "/hu/blog/first-post/" },
    { pathname: "/hu/contact/", target: "en", expected: "/en/contact/" },
    { pathname: "/en/contact/", target: "hu", expected: "/hu/contact/" },
    { pathname: "/contact/", target: "en", expected: "/en/contact/" },
  ] satisfies Array<{ pathname: string; target: Locale; expected: string }>;

  for (const { pathname, target, expected } of cases) {
    it(`maps ${pathname} → ${target} as ${expected}`, () => {
      expect(pagePath(pathname, target)).toBe(expected);
    });
  }
});

// Seam: page URLs vs. the canonical URL search engines index — the bare path
// is the English canonical (ADR 0024), so the /en/ duplicate tree points at
// it while /hu/ paths are their own canonical.
describe("canonicalPath", () => {
  it.each([
    ["/", "/"],
    ["/blog/first-post/", "/blog/first-post/"],
    ["/en/blog/first-post/", "/blog/first-post/"],
    ["/hu/blog/first-post/", "/hu/blog/first-post/"],
  ])("derives %s → %s", (pathname, expected) => {
    expect(canonicalPath(pathname)).toBe(expected);
  });
});

// Seam: content-entry ids (Astro glob loader) vs. the page locale — directory-
// based Tina localization (ADR 0015 decision 4) encodes the locale as the
// first path segment of the entry id.
describe("localeFromEntryId", () => {
  it.each([
    ["hu/malyva", "hu"],
    ["en/malyva", "en"],
    ["hu/blog/_index", "hu"],
    // Root-level documents created outside the locale folders (e.g. a blog
    // post saved at the collection root by the Tina editor) are English.
    ["malyva", defaultLocale],
  ])("derives %s → %s", (entryId, expected) => {
    expect(localeFromEntryId(entryId)).toBe(expected);
  });

  it("covers every locale declared in the locales array", () => {
    for (const locale of locales) {
      expect(localeFromEntryId(`${locale}/any`)).toBe(locale);
    }
  });
});

describe("entryIdForLocale", () => {
  it("builds the per-locale entry id", () => {
    expect(entryIdForLocale("hu", "config")).toBe("hu/config");
    expect(entryIdForLocale("en", "config")).toBe("en/config");
  });
});

describe("entrySlugFromId", () => {
  it.each([
    ["hu/malyva", "malyva"],
    ["en/malyva", "malyva"],
    ["hu/blog/_index", "blog/_index"],
    ["malyva", "malyva"],
  ])("strips the locale segment from %s → %s", (entryId, expected) => {
    expect(entrySlugFromId(entryId)).toBe(expected);
  });

  it("keeps hu and en slugs identical so hreflang alternates pair 1:1", () => {
    expect(entrySlugFromId("hu/Vilagosmalyva")).toBe(entrySlugFromId("en/Vilagosmalyva"));
  });
});
