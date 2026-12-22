# Product catalog

Catalogue of handmade baby products buyers browse. Products managed in Vendure
(edited in stock dashboard's product configurator editor), each optionally with
configurable fields (options, embroidery, material picks), listed on one
searchable, filterable product list with detail page per product. Catalog not
stored in any CMS — former Tina product collections removed after site cutover
(roadmap epic 4).

> **Model note (ADR 0009/0010/0011).** Commerce model owned by canonical product
> definition in Vendure: definition `id` = native product's `productId`; field
> kinds map to `input`, `choice` (presentation `select`/`radio`/`color`),
> `toggle`, `material`, `embroidery`; `forbiddenMaterialCombinations` = banned
> material combinations. `can_be_ordered` has no definition counterpart:
> orderability + visibility one switch, native product `enabled` (owner decision
> 2026-11 — shop API serves only enabled products; disabled product neither
> listed nor configurable).
>
> Native Product owns name + slug (ADR 0011 decision 1); definition sync never
> writes them. Generated product carries exactly one native variant
> ([ADR 0016](../adr/0016-one-variant-per-configurable-product.md)): SKU =
> definition id; name = native product name in every language; price = base price
> (display only — orders price from definition + line selections); no option
> groups. Rename on stock product form re-syncs it; stock product save without
> name does not.
>
> Product without definition = **ready-made product**: enabled native product
> ordered as-is, no configurator, managed entirely on stock product page
> ([ADR 0018](../adr/0018-ready-made-products-and-stock.md),
> [ADR 0019](../adr/0019-ready-made-product-options.md)). Either single variant,
> or option groups with one owner-made variant per offered combination (Vendure's
> own option groups + variants — not every combination must exist). Each
> variant's price is its own (display + order pass-through); stock tracked
> (`stockOnHand` per variant, Vendure default global tracking); product whose
> every variant sold out hides from storefront (below). Only configurator
> products carry configuration on pages.
>
> Product type = value of public `babasarok-product-type` facet on native product
> (ADR 0011 decision 2), not definition field. Display fields = native Vendure
> custom fields: `shortDescription`, `tagline`, `date` ("newest first" sorting),
> `popularityRank` (nullable int, 1 = most popular; curated "Népszerű" sort,
> unranked after ranked), `icon` (Asset relation) on `Product`; plus
> `galleryDescription` on `Asset` for per-image gallery text — all editable in
> stock dashboard, outside canonical configurator model. "Configurator" here =
> buyer-facing order form; admin-side editor = dashboard's product configurator
> editor.

## Requirements

### Product content model

Model each product as content carrying at least: identifier (`product_id`), title,
single product type from fixed classification set, tagline (free-text subtitle),
short description, body content, images (thumbnail + optional gallery entries with
descriptions), base price, `can_be_ordered` flag.

- **Scenario: Product with configurable options** — WHEN product defines
  configurable fields (radios, selects, toggles, colors, free inputs, embroidery)
  with per-option prices → shape includes fields with labels, types, options, prices
  so order form can render/price them.
- **Scenario: Product with material fields** — WHEN product requires materials →
  shape includes `material` fields, each with label, colour count, available
  material choices (per-choice prices), so order form collects one material (and
  colours) per field; forbidden cross-field combinations listed at product level.

### Product list: search, filtering, and sorting

- Single product list page showing all enabled products (no pagination); each
  entry links to detail page; tagline as category line.
- Visibility + orderability one switch — native product `enabled` (shop API serves
  only enabled); product without known type listed, only drops out of type
  filters.
- Sold-out ready-made product (saleable stock 0 on every variant) not a storefront
  product: drops out of list, search, sitemap, home block; detail page shows "not
  found".
- Page = prerendered shell; list island loads catalog in browser (ADR 0017):
  skeleton then list; unreachable backend → inline error with retry, not partial
  data. With:
  - **Text search** over title + short description.
  - **Type filter**: multiple selections within dimension OR-combined.
  - **Ready-made filter**: one checkbox for products ordered as-is from stock;
    AND-combines with other dimensions.
  - **Set filter**: matches when member of selected set; multiple selections
    OR-combined.
  - **Sorting**: `popularityRank` (default), newest first, or name (title
    ascending). Unranked follow ranked, name-ascending among themselves.
- Active search text, selected types, selected sets, ready-made filter, sort order
  SHALL be URL query parameters; page applies on load + updates as visitor changes
  view, so any filtered view shareable. Dimensions AND-combine with each other +
  search text.
- No matches → empty state with way to clear filters.
- List needs JavaScript (ADR 0017): without it only header + skeleton.

- **Scenario: Browsing the catalogue** — WHEN visitor opens product list → sees
  all non-hidden products in curated popularity order, no pagination.
- **Scenario: Text search** — WHEN visitor types search term → list narrows to
  products whose title/short description matches, no reload.
- **Scenario: Filtering by type** — WHEN visitor selects ≥1 product types → list
  shows only products of selected types, combined with other active dimensions.
- **Scenario: Filtering by set** — WHEN visitor selects product set → list shows
  only member products of selected sets.
- **Scenario: Sorting by popularity** — WHEN visitor opens list without sort
  parameter or selects popularity sorting → ordered by ascending `popularityRank`;
  unranked follow alphabetically.
- **Scenario: Sorting by name** — WHEN visitor selects name sorting → alphabetical
  by title ascending.
- **Scenario: Deep link to a filtered view** — WHEN visitor opens list URL with
  search/filter/sort parameters → list displayed with those applied.
- **Scenario: No matching products** — WHEN no product matches active search +
  filters → empty state with affordance to clear filters.
- **Scenario: Backend unreachable** — WHEN catalog cannot load → list shows error
  + retry button instead of products.

### Material pages and home product block

- Material list = one prerendered page (no pagination; former
  `/material/page/N/` redirect to `/material`) whose island lists all materials
  ordered by label, each linking to `/material/<slug>/`.
- Material page shows label, subtitle, thumbnail, colors, markdown description
  (`Markdown.svelte`), previous/next links; unknown slug shows "not found"
  (crawlers get 404, see detail page below).
- Home product block = client island showing `itemCount` (from `product.json`)
  most popular listed products; title + button stay prerendered.
- Catalog images from asset server presets as webp (`card-sm`, `card-lg`,
  `hero-sm`, `hero-md`, `hero-lg`; plain asset URLs serve original; other
  presets/sizes rejected). Crop presets (`card-sm`, `card-lg`) honour asset's
  focal point set in dashboard: URLs carry `fpx`/`fpy` from it, or
  `fpx=0.5&fpy=0.5` (centre crop) when none; resize presets (`hero-*`) ignore
  focal points.

### Catalog sitemap and search

- `/sitemap-catalog.xml` (on demand, cached 1 h; 503 when backend unreachable,
  never empty sitemap) lists product + material detail pages; referenced from
  `/sitemap-index.xml`.
- Header search dialog merges Pagefind results (blog, static pages) + matches from
  `/search-index.json` (on demand, cached 60 s: listed products + materials,
  searched client-side ignoring case/accents), products first then materials; a
  catalog hit replaces Pagefind hit for same URL.

### Product detail page

- Detail page per product: title, image gallery (thumbnail + gallery images with
  descriptions), body content, sharing links to social networks.
- Markdown descriptions render in browser with raw HTML escaped, unsafe link
  schemes dropped, host-relative asset image paths (`source/ab/file.jpg`)
  rewritten to asset-server preset URLs.
- Page SHALL embed an order form for product (every product shop API serves is
  enabled + orderable): order configurator for configurator product; ready-made
  product gets plain order block — variant price, quantity picker, add-to-basket —
  no configuration controls.
- Ready-made product with option groups additionally shows one chip row per option
  group (options some live variant carries, in groups'/options' own order); picked
  chips select one variant whose price + stock block shows. Page starts on first
  variant in stock (or, when editing basket line, line's variant while in stock).
  Option no in-stock variant carries renders disabled ("elfogyott" for screen
  readers); picking option moves to in-stock variant keeping most other picks, so
  missing/sold-out combination can never be selected.

- **Scenario: Picking an option** — WHEN visitor picks "L" on ready-made product
  with sizes → block shows L variant's price + stock; quantity capped at L stock.
- **Scenario: A sold-out option** — WHEN every variant carrying "S" sold out but
  "L" in stock → product stays listed; "S" chip disabled.
- **Scenario: Viewing a product** — WHEN visitor opens detail page → shows
  gallery, description content, share links built from canonical URL.
- **Scenario: Viewing an orderable product** — WHEN visitor opens detail page of
  orderable product → page embeds order form beside gallery — configurator on
  configurator product; plain quantity + price block on ready-made.

- Detail page = one on-demand page `/product/<slug>/` never waiting for backend
  for visitor (ADR 0017): answers shell at once; island loads product + shared
  catalog in browser, showing skeleton then page (product name as tab title),
  inline error + retry when backend unreachable, or "not found" for unknown slug
  or sold-out ready-made product.
- Data from shop API: gallery = featured asset followed by remaining Vendure assets
  as `hero-*` presets (assets alone if no featured asset), so first picture matches
  list thumbnail; previous/next link newest-first product order; set + related
  panels from product groups.
- Search + link-preview crawlers (recognised by user agent) instead wait for item:
  HTML carries title, short description, preview image; unknown slug 404;
  unreachable backend 503. Material pages behave same.

- **Scenario: Sharing a product link** — WHEN link-preview crawler fetches detail
  page → HTML head carries product name, short description, image.
- **Scenario: Opening a product** — WHEN visitor opens detail page → page frame
  shows at once with loading skeleton; replaced by product once catalog loads.
- **Scenario: Browsing between catalog pages** — WHEN visitor moves between
  catalog pages within a minute → already loaded catalog shows without waiting;
  data older than a minute refreshes in background.

- Configurator fed by product's canonical definition (adapted to configurator
  field model); shows live unit + total price from shared pricing package; unpicked
  option prices at first listed option; length product shows no price until length
  entered.
- Standalone percentage discount not in definition → no discount line shown.
- Add-to-basket button + adding set members disabled until Vendure basket (S5)
  lands; legacy localStorage basket not read/written by page.

### Product configurator fields

- Support configurable fields: radio, select, toggle, color, free input,
  embroidery.
- Fields may carry prices (additional cost when selected/enabled; embroidery per
  word or flat); visibility MAY depend on another field's value (`depends_on`);
  fields hidden by unmet condition MUST NOT contribute to price or order.

- **Scenario: Conditional field** — WHEN field depends on unselected field → not
  visible; does not affect item price or submitted order.
- **Scenario: Embroidery option** — WHEN buyer enables embroidery field with text
  + thread color → contributes price (per word or flat); text + resolved color
  label appear in order.

### Product availability for ordering

Every product ordering UI can reach is orderable: visibility + orderability one
switch (native product `enabled`; shop API serves only enabled). Disabled product
not listed, cannot be configured, no order line can target it.

### Ready-made stock

- Track ready-made stock on each variant via Vendure default inventory
  (`stockOnHand` on stock product page; sold-out variant =
  `saleable stock = stockOnHand − stockAllocated − threshold ≤ 0`; product hides
  everywhere once every variant sold out).
- Shop API exposes each variant's `saleableStock` (null if untracked).
- Storefront SHALL present ready-made product as stocked, not made-to-order:
  "raktári termék" badge on page + list card; stock count on both (list card sums
  in-stock variants; none when one untracked); quantity stepper capped at picked
  variant's saleable stock.
- Basket only checks stock: adding/adjusting refused or clamped when saleable
  stock doesn't cover quantity, but line holds nothing.
- **Placed order holds unit:** stock allocates on checkout submit
  (`AddingItems → ArrangingPayment`, final state), so next buyer cannot add/check
  out unit. Cancelling placed order releases unit; fulfilling sells it
  (`stockOnHand` drops) + releases allocation.
- Buyer whose basket line lost unit race sees `OUT_OF_STOCK` (order-basket spec) +
  cannot check out until line removed; at transition Vendure stock guard also
  refuses.
- Configurator products unaffected: variants untracked, never out of stock.
- Each product carries production time in days, editable in dashboard product form
  (`productionDays`); empty → kind default: configurable per channel in dashboard
  channel settings (`configuratorProductionDays`, `readyMadeProductionDays`),
  fallback 3 weeks configurator, 1 week ready-made when channel sets nothing.
- Checkout production-time note (locale dictionaries) shows basket's longest
  line's production time; empty basket no note; covers whole order, no
  separate-shipment claim.

- **Scenario: One unit, two baskets** — WHEN two buyers both add single ready-made
  unit → both adds succeed (basket holds nothing); first submitted checkout takes
  unit.
- **Scenario: The losing basket** — WHEN second buyer submits checkout after unit
  taken → line flagged `OUT_OF_STOCK`; transition refused; removing line is way
  forward.
- **Scenario: Cancel frees the unit** — WHEN owner cancels placed order → unit
  saleable again; next buyer can check it out.
- **Scenario: Sold out hides the product** — WHEN unit fulfilled or owner sets
  `stockOnHand` 0 → product drops out of list, search, sitemap, home block; detail
  page "not found".
- **Scenario: Ordering no more than there is** — WHEN buyer raises quantity of
  ready-made product with 1 unit → stepper stops at stock; page shows stock count.
- **Scenario: In-stock-only basket at checkout** — WHEN basket holds only
  ready-made lines → checkout shows ready-made default (1 week) unless product
  overrides.
- **Scenario: Mixed basket at checkout** — WHEN basket holds ready-made +
  made-to-order line → checkout shows longest line's production time covering
  whole order, no separate shipment claim.
- **Scenario: Overridden production time** — WHEN owner sets production days on
  product (e.g. 3 days on santa-line product) → checkout + emails show that
  product's time when basket's longest.

### Product page order configurator

- Product page configurator SHALL let buyer set quantity, choose field options +
  materials, see live item price (incl. set discount status), add line to basket,
  add related set members.
- SHALL surface item's set status (active discount, pending partner, pending
  material with one-click sync) per product-sets capability.

- **Scenario: Adding to the basket from the product page** — WHEN buyer configures
  product on page and adds → basket gains line; nav basket reflects new count.
- **Scenario: Adding a related set member** — WHEN buyer configuring set member
  and another member of same set suggested → buyer can add related member without
  leaving page.

### Product page deep links

- Configurator SHALL support prefilling new line from URL query parameters:
  quantity (`count`), field values keyed by field name (incl. embroidery
  enablement + thread color; material field selections with `<name>_colors`
  companion).
- Prefilled values SHALL be validated against product options like normal
  selections.

- **Scenario: Deep link with preselected options** — WHEN visitor opens page
  whose URL prefills options + materials → configurator starts with selections +
  computed price.
- **Scenario: Unknown or invalid prefilled values** — WHEN query parameter
  references unknown field, option or material → ignored; configurator starts
  unselected for that part.

### No material or colour browsing

- Catalog SHALL carry no material/colour facets + no per-material collections
  ([ADR 0016](../adr/0016-one-variant-per-configurable-product.md)): colours +
  materials are order-line selections; browsing/filtering by them out of scope
  (owner decision).
- Material writes SHALL enqueue no definition sync: nothing native a generated
  product carries depends on material.

### The generated variant

- Definition sync SHALL keep exactly one live native variant per generated
  product (model note) + update it in place; product with >1 live variant fails
  sync rather than guessing.
- Definition stale while variant differs from plan (missing, extra, SKU, name in
  any language, price); configurator lists differences; next save restores
  planned variant.

- **Scenario: Variant price edited on the stock page** — WHEN owner edits generated
  variant price outside configurator → definition shows stale with price
  difference; next configurator save writes base price back.

### Owner-maintained facets (product type, thread colors)

Vendure catalog SHALL carry two owner-maintained facets on stock dashboard pages
(ADR 0011 decisions 2 + 3); no sync writes them.

- **Terméktípus** (`babasarok-product-type`, public): one value per product type,
  code = type id (`racsvedo`, `takaro`, `lepedo`, `parna`, `babafeszek`, `zsak`,
  `kiegeszito`). Product's type = its value on stock product page's Facet Values
  block (product level, not variants); new types added on stock Facets page without
  deploy. Canonical definition carries no `type`.
- **Cérna színek** (`babasarok-thread-color`, private): one value per embroidery
  thread color, code = color id, name (translatable) = label. Each value has
  custom fields `hex` (nullable, `#rrggbb`) + `swatch` (nullable Asset relation),
  edited on stock facet-value page. Value with neither renders as neutral chip.

Both facets + values owner-maintained on stock dashboard (one-off catalog import
seeded current values; importers removed at cutover).

- **Scenario: Owner adds a product type** — WHEN owner creates value in
  product-type facet → assignable to products on stock product page, no deploy.

### Translatable catalog text

Owner-entered catalog text SHALL be translatable (ADR 0011 decision 6):

- Material/color text (label, subtitle, description; color label) stored per
  language in Vendure translation entities. Materials page edits dashboard current
  content language; shows Hungarian text as placeholder for untranslated field. A
  material needs Hungarian label; other languages optional.
- Definition text (field labels, tooltips, placeholders, suggestion labels, choice
  option labels) = `LocalizedText`: object keyed by language code with `hu`
  required, others optional. Ids, codes, patterns not text. Configurator edits
  current content language + shows Hungarian as placeholder; saving definition
  without `hu` rejected.
- Generated variant written with one translation per language of native product
  name; loses languages product no longer has.
- Server messages naming definition field/option use request language.

- **Scenario: Untranslated text falls back to Hungarian** — WHEN text resolved for
  language with no entry → Hungarian text used.
- **Scenario: Editing a non-default content language** — WHEN owner switches
  content language to English and edits field label → only English entry changes;
  Hungarian shows as placeholder while English empty; clearing English removes it.
- **Scenario: Material translated** — WHEN material saved with English label →
  label resolves in English wherever buyer-facing text names it, next to
  Hungarian.

### Definition lifecycle with the native product

- Delete product's canonical definition when native product behind it deleted
  through stock product list or API (ADR 0011 decision 4), so no orphan definition
  whose next sync fails remains.
- Deleting through configurator keeps removing both.

- **Scenario: Stock delete of a generated product** — WHEN native product a
  definition generated deleted in stock dashboard or via API → definition deleted
  with it, same flow.
- **Scenario: Configurator delete** — WHEN product deleted through configurator →
  both definition + native product removed, as before.

### Single save on the product page

- Stock product page action bar SHALL carry one Update button for generated
  product, replacing stock one (Enabled switch kept).
- Saves page form (name, slug, description, enabled …) when dirty + valid, and
  configurator editor when it has unsaved changes; each shows own errors; one
  failing doesn't stop other.
- Configurator block has no save button of own (delete + sync status remain); on
  non-generated product button behaves as stock.
- Navigating away/reloading with unsaved configurator changes asks confirmation,
  like stock form.

- **Scenario: Rename and configurator edit** — WHEN generated product's name + a
  configurator field both edited and Update clicked once → both persisted; sync
  starts.
- **Scenario: Nothing changed** — WHEN neither page form nor configurator has
  changes → Update button disabled.
- **Scenario: Leaving with configurator changes** — WHEN configurator field edited
  and not saved; AND user navigates away/reloads → confirmation asked before
  discarding.

### Sync recovery

- Worker SHALL on start fail sync jobs previous worker left running + re-queue
  every definition whose sync pending or failed without queued job.
- Re-queued sync restarts from zero (interrupted transaction rolled back).
- Failed re-queue self-heals failure whose cause deploy removed: stored error
  clears on next worker start without new save. Failure with surviving cause fails
  again.
- Assumes single worker. Worker stop grace period SHALL exceed Vendure 20 s
  shutdown wait so redeploy defers running job.

- **Scenario: Worker killed mid-sync** — WHEN worker dies while sync runs and
  worker starts again → leftover running job marked failed; definition syncs again
  without new save.
- **Scenario: Pending sync already queued** — WHEN worker starts and pending
  definition has queued job → no second job queued.
- **Scenario: Failed sync whose cause a deploy removed** — WHEN worker starts and
  failed definition has no queued job → sync re-queued; once succeeds, stored error
  clears.

### Shop API catalog surface

Expose on Vendure shop API everything storefront renders for catalog without
making private data public. Site reads it with plain query documents validated by
zod schemas (`src/lib/catalog/`), over injected-`fetch` transport
(`src/lib/vendure/`) sending request language as `?languageCode=` (currently
`hu`).

- `Product.productDefinition: JSON` — stored canonical definition (`null` for
  native product without one); loaded once per request for all products of that
  request. Site validates with shared canonical schema
  (`backend/src/shared/product-definition`, imported as
  `@babasarok/product-definition`) + resolves `LocalizedText` with `resolveText`.
  Configurator adds to product's one variant read with stock
  `product(slug) { variants { id } }`; page decides orderability.
- Ready-made products use stock `Product.optionGroups` (names + order) + each
  variant's `id`, price, `stockLevel`, `saleableStock`, `options { id }`; basket
  line reads variant's `options { name group { name } }`. Reading variant options
  confined to modules allowlisted in `eslint/variant-option-reads.ts` (ADR 0019).
- `materials` / `material(slug)` — materials with request-language
  `label`/`subtitle`/`description`, thumbnail, colors (`id`, `label`, `hex`,
  `asset`).
- `productGroups` — projection of private "Szettek" + "Kapcsolódó termékek" child
  collections: `id` (slug), `kind` (`set` | `related`), `label`, `discount` (sets
  only), `productIds` (definition ids). Groups with <2 known members and sets
  without positive discount omitted. Collections stay private.
- `catalogPromotions` — active, non-exhausted, automatic promotions in request
  channel (enabled, within start/end window, without coupon code, global
  `usageLimit` not reached, excluding customer-group + product-set promotions):
  `id`, localized `name`, `kind` (`percentage` | `fixed` | `freeShipping` |
  `buyXGetY`), `scope` (`item` | `order` | `shipping`), `value`, `variantIds`,
  `facetValueIds`, `conditions` (`minimumOrderAmount`, `containsProducts`,
  `hasFacetValues`, `buyXGetY`). Single-item conditions (`minimum = 1`) overlapping
  action targets absorbed into `variantIds`/`facetValueIds` with `conditions: []`.
  Product cards show sale badge (`−N%` / `−X Ft`) + "On sale" filter when
  discounted items exist; product pages show variant-aware sale badge,
  struck-through list price beside discounted price, storewide notices
  (unconditional free shipping / fixed order discount), conditional offer callouts
  (multi-buy, Buy X Get Y, minimum order, cross-sell).
- `threadColors` — values of private thread-color facet (`id` = facet value code,
  `label`, `hex`, `swatch`); facet hidden from shop's `facets`.
- Native `Product` custom fields (`shortDescription`, `tagline`, `date`,
  `popularityRank`, `icon`) + `Asset.galleryDescription` public.

- **Scenario: Popularity order** — WHEN products sorted by popularity → ranked
  first by ascending `popularityRank`; unranked follow in existing order.
- **Scenario: Invalid definition** — WHEN response's `productDefinition` doesn't
  match canonical schema → catalog read fails instead of rendering partial data.

Out of scope for now: long product and material descriptions.
