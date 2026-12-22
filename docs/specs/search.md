# Site search

Site-wide search over static build, powered by Pagefind (indexed at build time by
astro-pagefind integration, searched client-side). Opened from search icon button
in header navigation, before basket button on every breakpoint.

## Requirements

### Search index

Index static HTML output as part of every build. Only page content indexed:

- **Scenario: Content-only indexing** — WHEN search index built → only page's
  content area (`#content`) indexed; navigation, header, footer text never match
  queries or appear in results.
- **Scenario: CMS scaffolding excluded** — WHEN build output contains TinaCMS
  admin pages → those pages not indexed (no content area).
- **Scenario: Listing grids excluded** — WHEN pages list products as cards
  (product list, home page, material pages) → card titles (product names) not
  indexed from those pages, so only product detail page ranks for its own name.

### Product result ranking

Always show product pages above every other result:

- **Scenario: Product query** — WHEN query matches ≥1 product page (section
  `Termékek`) → those pages appear first in relative relevance order; all
  non-product pages follow in own relative relevance order.

Product pages' `<h1>` additionally carries `data-pagefind-weight="10"`, so name
matches dominate within each ordering.

### Section tagging

Tag each page with its section as page-level metadata
(`data-pagefind-meta="section:..."` in base layout): `Termékek` (`/product`),
`Referenciamunkák` (`/blog`), `Anyagok` (`/material`), `Főoldal` (`/`); other
pages no section.

- **Scenario: Result section label** — WHEN result has section tag → section name
  displayed on result row in search dialog.

### Search UI

Provide search dialog from navigation:

- **Scenario: Opening and closing** — WHEN visitor activates search icon button →
  modal search dialog opens (native `<dialog>` via Invoker Commands, no framework
  JS), focuses search input, closes on close button, Escape, or — where supported,
  `closedby="any"` — click outside.
- **Scenario: Searching** — WHEN visitor types query → matching pages appear with
  title + excerpt (Pagefind search API, our layout), linking to page; two nav
  dialogs (mobile, desktop) keep independent state; pending query summary line
  announces progress politely to screen readers.
- **Scenario: No build output yet** — WHEN dev server runs before first production
  build → searching shows unavailable message (`/pagefind/` bundle only exists
  after build); run `npm run build:local` once to enable it.
