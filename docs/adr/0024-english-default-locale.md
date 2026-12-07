# ADR 0024 — English as the default locale

Status: proposed

Supersedes [ADR 0015](0015-multi-language-site-architecture.md) decision 1
(Hungarian unprefixed) once accepted; decision 6's hreflang-by-sitemap
mechanism carries over unchanged.

Slovak (added 2026-12-07) follows the Hungarian pattern throughout: `/sk/…`
is its own canonical tree, annotated `sk-SK` in the sitemaps, negotiated
from the bare URLs like Hungarian, and the Barion redirect sends Slovak
buyers to `/sk/payment/confirmation`.

## Context

ADR 0015 made Hungarian the unprefixed default to spare the existing URLs an
SEO reset when English arrived under `/en/`. The owner now wants the reverse
emphasis: the bare front door must serve **English** for crawlers and
indexers that don't run the site's client-side language negotiation, and
Hungarian moves to `/hu/…`. The existing `/en/` tree stays reachable — old
English links must keep working.

Mechanical facts that shape the decision:

- The i18n layer (ADR 0015) derives everything from one `defaultLocale`
  constant in `src/lib/i18n.ts` — `localeFromPathname`, `localizedPath`,
  entry-id mapping, the front-door negotiation — so the flip itself is a
  one-line change plus the URL-semantics decisions below.
- **Old Hungarian deep links cannot be 301-redirected to `/hu/`.** Every bare
  path that served Hungarian before the flip serves English after it, and the
  same path cannot both redirect and serve the new English page (redirect
  rules take precedence over prerendered assets on Cloudflare).
- The language negotiation is client-side (ADR 0015); before this ADR it ran
  on the bare front door only.
- The backend's Barion integration builds the buyer's post-payment redirect
  URL and encodes the prefix scheme itself
  (`backend/src/plugins/barion/barion-config.ts`).
- Both locale dictionaries are complete (`en` `satisfies` `hu`'s key shape),
  and every Tina collection already stores content under `en/` and `hu/`
  subdirectories — no content migration rides on the flip.

## What matters (ranked)

1. **Crawlers see English at the bare URLs** — the owner's requirement; the
   negotiation must stay client-side so non-hydrating crawlers are unaffected.
2. **No duplicate-content confusion** — `/en/…` pages duplicate the bare
   English pages; search engines must see one canonical per document.
3. **Hungarian stays reachable and indexable** — `/hu/…` is the Hungarian
   canonical, paired with the bare URLs through hreflang.
4. **Cacheability unchanged** — no `Accept-Language`-dependent server
   responses; negotiation stays client-side.
5. **Humans land on their language** — including on bare deep links from
   search results, ads and shared links, which used to serve Hungarian.

## Options

- **Bare = English canonical, `/hu/` = Hungarian, `/en/` stays as live
  duplicates canonicalizing to bare (chosen).** Old `/en/` links keep working
  untouched; the bare URLs swap content language in place, guided for
  crawlers by hreflang and the sitemap.
- **Redirect `/en/…` → bare.** Loses the "keep `/en`" requirement.
- **Serve English only under `/en/`, keep Hungarian unprefixed.** Contradicts
  the owner's requirement that the front door serve English to crawlers.
- **Do nothing.** The bare URLs stay Hungarian.
- **Negotiate on the bare front door only.** Hungarian visitors arriving on a
  bare deep link (every pre-flip Hungarian URL) see English — this proved to
  be a real traffic problem.
- **Also send English visitors to `/en/…`.** Every content link resolves to
  the bare canonical, so the URL would flip between spellings mid-visit, and
  a JS-rendering crawler (en-US) would be redirected from the canonical to a
  duplicate that points back at it.

## Decision

1. **`defaultLocale: "en"`; the bare path is the English canonical.**
   `/hu/…` is the Hungarian canonical (new page tree mirroring the `/en/`
   wrapper pattern). `/en/…` pages stay as live duplicates: each emits
   `rel=canonical` (and `og:url`) pointing at its bare URL, and the sitemap
   integration excludes `/en/` paths — only bare ↔ `/hu/` pairs are listed
   and cross-linked. A `canonicalPath` helper next to `localizedPath`
   centralizes the rule.
2. **hreflang stays sitemap-based** (ADR 0015 decision 6): the sitemap
   integration's `i18n` option and the catalog sitemap's alternates now
   annotate bare URLs as `en` and `/hu/` URLs as `hu-HU`.
3. **No server-side redirects accompany the flip.** Old Hungarian deep links
   transition by recrawl; the updated hreflang and sitemaps point crawlers at
   `/hu/`. Known wart, mirroring today's `/en/` behavior: the single static
   `404`/`500` assets render English on `/hu/` misses.
4. **The Barion redirect flips with the site**: English buyers go to the
   bare confirmation page, Hungarian buyers to `/hu/payment/confirmation`,
   and unknown languages fall back to Hungarian (messages and page) — the
   same `messageLanguage` fallback as today. Site and backend deploy together
   (one pipeline, one PR).
5. **The RSS feed at `/rss.xml` becomes the English blog feed**; a new
   `/hu/rss.xml` serves the Hungarian blog.
6. **`productTypeLabel` maps `hu` to the Hungarian label explicitly** instead
   of "the default locale's label" — the bilingual table's Hungarian column
   must not follow the default locale.
7. **`localizedPath` strips any locale prefix**, not just the default's — a
   link from an `/en/` page to Hungarian must produce `/hu/…`, and links
   inside the duplicate tree resolve to the bare canonical.
8. **Every bare URL negotiates the language client-side** (a bundled script
   in `Base.astro`, on full loads and ClientRouter navigations): a visitor
   whose switcher choice — or, without one, first matching browser language
   — is Hungarian is sent to the `/hu/` twin, keeping query and hash.
   English and unmatched visitors stay on the bare canonical; `/hu/…` and
   `/en/…` URLs are authoritative, and so are history traversals (back and
   forward restore the page as it was). The English page may flash before the
   redirect.

## Rollout

One PR; site and backend deploy together. After deploy: verify the built
sitemaps pair bare ↔ `/hu/` and list no `/en/` URLs, verify canonical tags in
the built HTML, and resubmit the sitemap in Search Console (owner step).
