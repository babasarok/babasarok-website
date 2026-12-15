# Product catalog

Catalogue of handmade baby products that buyers can browse. Products are
managed in Vendure (edited in the stock dashboard's product configurator
editor), each optionally carrying configurable fields (options, embroidery,
material picks), and are listed on a single searchable, filterable product list
with a detail page per product. The catalog is not stored in any CMS — the
former Tina product collections were removed after the site cutover (roadmap
epic 4).

> **Model note (ADR 0009/0010/0011).** The commerce model is owned by the
> canonical product definition stored in Vendure: the definition's `id` is the
> native product's `productId`, field kinds map to `input`, `choice`
> (presentation `select`/`radio`/`color`), `toggle`, `material` and
> `embroidery`, and `forbiddenMaterialCombinations` are the banned material
> combinations. `can_be_ordered` has no definition counterpart: orderability
> and visibility are one switch, the native product's `enabled` (owner
> decision 2026-11 — the shop API serves only enabled products, so a disabled
> product is neither listed nor configurable).
> The native Product owns its name and slug (ADR 0011 decision 1); the
> definition sync never writes them. A generated product carries exactly one
> native variant ([ADR 0016](../adr/0016-one-variant-per-configurable-product.md)):
> SKU = the definition id, name = the native product's name in every language,
> price = the base price (display only — orders price from the definition and
> the line's selections); no option groups. A rename on the stock product form
> re-syncs it; a stock product save without a name does not.
>
> A product without a definition is a **ready-made product**: an enabled native
> product ordered as-is, with no configurator, managed entirely on the stock
> product page ([ADR 0018](../adr/0018-ready-made-products-and-stock.md),
> [ADR 0019](../adr/0019-ready-made-product-options.md)). It has either a
> single variant, or option groups with one owner-made variant per offered
> combination (Vendure's own option groups and variants — not every
> combination has to exist). Each variant's price is its own price (display
> and order pass-through) and its stock is tracked (`stockOnHand` per
> variant, Vendure's default global tracking); a product whose every variant
> is sold out hides from the storefront (below). Only configurator products
> carry configuration on their product pages.
>
> The product type is a value of the public
> `babasarok-product-type` facet on the native product (ADR 0011 decision 2),
> not a definition field. Display fields are native Vendure custom fields:
> `shortDescription`, `tagline`, `date` ("newest first" sorting),
> `popularityRank` (nullable int, 1 = most popular; the curated "Népszerű"
> sort, unranked products after ranked ones) and `icon` (an Asset relation) on
> `Product`, plus a `galleryDescription` custom field on `Asset` for the
> per-image gallery text — all editable in the stock dashboard. They stay
> outside the canonical configurator model.
> "Configurator" in this spec means the buyer-facing order form; the
> admin-side editor is the dashboard's product configurator editor.

## Requirements

### Product content model

The system SHALL model each product as CMS content carrying at least: an
identifier (`product_id`), title, a single product type drawn from a fixed
set of classification values, a tagline (free-text subtitle), short
description, body content, images (thumbnail plus optional gallery entries
with descriptions), a base price, and a `can_be_ordered` flag.

- **Scenario: Product with configurable options**
  - WHEN a product defines configurable fields (radios, selects, toggles,
    colors, free inputs, embroidery) with per-option prices
  - THEN the product's shape includes those fields with their labels, types,
    options and prices so the order form can render and price them
- **Scenario: Product with material fields**
  - WHEN a product requires materials
  - THEN the product's shape includes `material` fields, each carrying its own
    label, colour count, and its own set of available material choices (with
    per-choice prices), so the order form can collect one material (and its
    colors) per field; any forbidden cross-field material combinations are
    listed at the product level

### Product list: search, filtering, and sorting

The system SHALL provide a single product list page showing all enabled
products (no pagination), each entry linking to the product detail page, with
its tagline as the category line. Visibility and orderability are one switch —
the native product's `enabled` (the shop API serves only enabled products); a
product without a known type is
listed and only drops out of type filters. A sold-out ready-made product
(saleable stock 0 on every variant) is not a storefront product: it drops out of the
list, search, sitemap and home block, and its detail page shows "not found".
The
page is a prerendered shell whose list island loads the catalog in the browser
(ADR 0017): a skeleton first, then the list; an unreachable backend shows an
inline error with a retry instead of partial data. With:

- **Text search** over product title and short description.
- **Filtering by product type**: multiple selections within the type
  dimension are OR-combined.
- **Filtering to ready-made products**: one checkbox selecting the products
  ordered as-is from stock; it AND-combines with the other dimensions.
- **Filtering by product set**: a product matches the set filter when it is
  a member of a selected set; multiple set selections are OR-combined.
- **Sorting**: by the `popularityRank` order (default), newest first,
  or by name (title, ascending). Products without a curated popularity
  position follow the ordered ones, name-ascending among themselves.

The active search text, selected types, selected sets, the ready-made
filter, and sort order SHALL
be expressed in URL query parameters; the page SHALL apply them on load and
update them as the visitor changes the view, so any filtered view is
shareable. Dimensions are AND-combined with each other and with the search
text. When no product matches, the list SHALL show an empty state with a way
to clear the filters. The list needs JavaScript (ADR 0017): without it the
page shows its header and skeleton only.

- **Scenario: Browsing the catalogue**
  - WHEN a visitor opens the product list
  - THEN they see all non-hidden products in the curated popularity order,
    without pagination
- **Scenario: Text search**
  - WHEN a visitor types a search term
  - THEN the list narrows to products whose title or short description
    matches, without a page reload
- **Scenario: Filtering by type**
  - WHEN a visitor selects one or more product types
  - THEN the list shows only products of the selected types, combined with
    any other active dimension
- **Scenario: Filtering by set**
  - WHEN a visitor selects a product set
  - THEN the list shows only the member products of the selected sets
- **Scenario: Sorting by popularity**
  - WHEN a visitor opens the product list without an explicit sort parameter,
    or selects popularity sorting
  - THEN the list is ordered by ascending `popularityRank`, with unranked
    products following it, alphabetically
- **Scenario: Sorting by name**
  - WHEN a visitor selects name sorting
  - THEN the list is ordered alphabetically by title, ascending
- **Scenario: Deep link to a filtered view**
  - WHEN a visitor opens a product list URL carrying search, filter, or sort
    parameters
  - THEN the list is displayed with those already applied
- **Scenario: No matching products**
  - WHEN no product matches the active search and filters
  - THEN an empty state is shown with an affordance to clear the filters
- **Scenario: Backend unreachable**
  - WHEN the catalog cannot be loaded
  - THEN the list shows an error with a retry button instead of products

### Material pages and home product block

The material list is one prerendered page (no pagination; the former
`/material/page/N/` URLs redirect to `/material`) whose island lists all
materials ordered by label, each linking to `/material/<slug>/`. A material
page shows the label, subtitle, thumbnail, colors, the markdown description
(rendered via `Markdown.svelte`) and previous/next links; an unknown slug shows
"not found" (crawlers get a 404, see the detail page below). The home page's
product block is a client island showing the `itemCount` (from `product.json`)
most popular listed products; its title and button stay prerendered. Catalog images come
from the asset server's presets as webp (`card-sm`, `card-lg`, `hero-sm`,
`hero-md`, `hero-lg`; plain asset URLs still serve the original, any other
preset or size is rejected). The crop presets (`card-sm`, `card-lg`) honour the
asset's focal point set in the dashboard: their URLs carry `fpx`/`fpy` from the
asset's focal point, or `fpx=0.5&fpy=0.5` (centre crop) when the asset has
none; the resize presets (`hero-*`) ignore focal points.

### Catalog sitemap and search

`/sitemap-catalog.xml` (on demand, cached 1 h; 503 when the backend is
unreachable, never an empty sitemap) lists the product and material detail
pages and is referenced from `/sitemap-index.xml`. The header search dialog
merges Pagefind results (blog, static pages) with matches from
`/search-index.json` (on demand, cached 60 s: listed products and materials,
searched client-side ignoring case and accents), products first, then
materials; a catalog hit replaces a Pagefind hit for the same URL.

### Product detail page

The system SHALL render a detail page per product showing its title, an image
gallery (thumbnail plus gallery images with descriptions), its body content,
and sharing links to social networks. Markdown descriptions render in the browser with raw HTML escaped, unsafe link schemes dropped, and host-relative asset image paths (`source/ab/file.jpg`) rewritten to asset-server preset URLs. The page SHALL
additionally embed an order form for that product (every product the
shop API serves is enabled and orderable): an order configurator for a
configurator product, and for a ready-made product a plain order block — the
variant's price, a quantity picker and add-to-basket — with no configuration
controls. A ready-made product with option groups additionally shows one
chip row per option group (the options some live variant carries, in the
groups' and options' own order); the picked chips select one variant, whose
price and stock the block shows. The page starts on the first variant in
stock (or, when editing a basket line, the line's variant while it is in
stock). An option no in-stock variant carries renders disabled ("elfogyott"
for screen readers); picking an option moves to the in-stock variant that
keeps the most of the other picks, so a combination that does not exist or
is sold out can never be selected.

- **Scenario: Picking an option**
  - WHEN a visitor picks "L" on a ready-made product with sizes
  - THEN the block shows the L variant's price and stock, and the quantity
    is capped at the L variant's stock
- **Scenario: A sold-out option**
  - WHEN every variant carrying "S" is sold out but "L" is in stock
  - THEN the product stays listed and the "S" chip is disabled

- **Scenario: Viewing a product**
  - WHEN a visitor opens a product's detail page
  - THEN the page shows the gallery, the description content, and share links
    built from the product's canonical URL
- **Scenario: Viewing an orderable product**
  - WHEN a visitor opens the detail page of a product that can be ordered
  - THEN the page embeds an order form for that product alongside the
    gallery — the configurator on a configurator product, the plain quantity
    and price block on a ready-made one

The detail page is one on-demand page at `/product/<slug>/` that never waits
for the backend for a visitor (ADR 0017): it answers a shell at once and its
island loads the product and the shared catalog in the browser, showing a
skeleton, then the page (and the product name as the tab title), an inline
error with a retry when the backend is unreachable, or "not found" for an
unknown slug or a sold-out ready-made product. Its data comes from the shop
API: the gallery is the featured asset followed by the product's remaining
Vendure assets as `hero-*` presets (the assets alone when there is no featured
asset), so the first picture always matches the list thumbnail; previous/next
link the newest-first product order, and the set and related panels come from
the product groups.
Search and link-preview crawlers (recognised by user agent) instead wait for
the item: their HTML carries its title, short description and preview image,
an unknown slug answers 404 and an unreachable backend 503. Material pages
behave the same way.

- **Scenario: Sharing a product link**
  - WHEN a link-preview crawler fetches a product's detail page
  - THEN the HTML head carries the product's name, short description and
    image
- **Scenario: Opening a product**
  - WHEN a visitor opens a product's detail page
  - THEN the page frame shows at once with a loading skeleton, replaced by the
    product once the catalog has loaded
- **Scenario: Browsing between catalog pages**
  - WHEN a visitor moves between catalog pages within a minute
  - THEN the catalog already loaded is shown without waiting, and data older
    than a minute is refreshed in the background

The configurator is fed by the product's canonical definition (adapted to the
configurator's field model) and shows the live unit and total price computed
with the shared pricing package; an option the buyer has not picked yet is
priced at the first listed option, and a length product shows no price until a
length is entered. The standalone percentage discount is not part of the
definition, so no discount line is shown. The add-to-basket button and adding
set members are disabled until the Vendure basket (S5) lands; the legacy
localStorage basket is not read or written by the page.

### Product configurator fields

The system SHALL support configurable product fields of the types radio,
select, toggle, color, free input, and embroidery. Fields may carry prices
(additional cost when selected/enabled; embroidery priced per word or flat),
and a field's visibility MAY depend on another field's value (`depends_on`);
fields hidden by an unmet condition MUST NOT contribute to the price or to the
order.

- **Scenario: Conditional field**
  - WHEN a field depends on another field that is not selected
  - THEN the field is not visible and does not affect the item's price or the
    submitted order
- **Scenario: Embroidery option**
  - WHEN a buyer enables an embroidery field with text and a thread color
  - THEN the embroidery contributes its price (per word or flat) to the item
    price and the text with the resolved color label appear in the order

### Product availability for ordering

Every product the ordering UI can reach is orderable: visibility and
orderability are one switch (the native product's `enabled`; the shop API
serves only enabled products). A disabled product is not listed, cannot be
configured, and no order line can target it.

### Ready-made stock

The system SHALL track a ready-made product's stock on each of its variants with
Vendure's default inventory (`stockOnHand` on the stock product page; a
sold-out variant is `saleable stock = stockOnHand − stockAllocated − threshold ≤
0`; the product hides everywhere once every variant is sold out). The shop API exposes each variant's
`saleableStock` (null for an untracked variant). The storefront SHALL present a
ready-made product as a stocked, not made-to-order item: a "raktári termék"
badge on its page and list card, its stock count on both (the list card sums
its in-stock variants; none when one is untracked), and the quantity
stepper capped at the picked variant's saleable stock. A basket only checks the stock:
adding or adjusting a line is refused or clamped when the saleable stock does
not cover the quantity, but the line holds nothing. A **placed order holds the
unit**: stock allocates when the buyer submits checkout (the
`AddingItems → ArrangingPayment` transition, the flow's final state), so the
next buyer cannot add or check out the unit any more. Cancelling the placed
order releases the unit; fulfilling it sells it (`stockOnHand` drops) and
releases the allocation. A buyer whose basket line lost the unit race sees the
`OUT_OF_STOCK` line reason (order-basket spec) and cannot check out until the
line is removed; at the transition Vendure's own stock guard refuses
additionally. Configurator products are unaffected: their variants are
untracked, so they are never out of stock.

Each product carries a production time in days, editable in the dashboard's
product form (`productionDays`); left empty, the kind's default applies —
configurable per channel in the dashboard's channel settings
(`configuratorProductionDays`, `readyMadeProductionDays`), falling back to
3 weeks for configurator and 1 week for ready-made products when the channel
sets nothing. The checkout's production-time note
(worded from the locale dictionaries) shows the basket's longest line's
production time; an empty basket shows no note. The note covers the whole
order, without any separate-shipment claim.

- **Scenario: One unit, two baskets**
  - WHEN two buyers both add the single ready-made unit to their baskets
  - THEN both adds succeed (a basket holds nothing), and the first submitted
    checkout takes the unit
- **Scenario: The losing basket**
  - WHEN the second buyer submits checkout after the unit was taken
  - THEN their line is flagged `OUT_OF_STOCK`, the transition is refused, and
    removing the line is the way forward
- **Scenario: Cancel frees the unit**
  - WHEN the owner cancels the placed order
  - THEN the unit is saleable again and the next buyer can check it out
- **Scenario: Sold out hides the product**
  - WHEN the unit is fulfilled or the owner sets `stockOnHand` to 0
  - THEN the product drops out of the list, search, sitemap and home block,
    and its detail page shows "not found"
- **Scenario: Ordering no more than there is**
  - WHEN a buyer raises the quantity of a ready-made product with 1 unit
  - THEN the stepper stops at the stock and the page shows the stock count
- **Scenario: In-stock-only basket at checkout**
  - WHEN the basket holds only ready-made lines
  - THEN the checkout shows the ready-made default (1 week) unless a product
    overrides it
- **Scenario: Mixed basket at checkout**
  - WHEN the basket holds a ready-made line together with a made-to-order line
  - THEN the checkout shows the longest line's production time, covering the
    whole order, without claiming a separate shipment
- **Scenario: Overridden production time**
  - WHEN the owner sets the production days on a product (e.g. 3 days on a
    santa-line product)
  - THEN the checkout and the emails show that product's time when it is the
    basket's longest

### Product page order configurator

The product page configurator SHALL let the buyer set the quantity, choose
field options and materials, see the live item price (including any set
discount status), add the line to the basket, and add related set members.
It SHALL surface the item's set status (active discount, pending partner,
pending material with one-click sync) per the product-sets capability.

- **Scenario: Adding to the basket from the product page**
  - WHEN a buyer configures a product on its page and adds it
  - THEN the basket gains the line and the nav basket reflects the new count
- **Scenario: Adding a related set member**
  - WHEN a buyer is configuring a set member and another member of the same
    set is suggested
  - THEN the buyer can add the related member without leaving the page

### Product page deep links

The product page configurator SHALL support prefilling a new line from URL
query parameters: quantity (`count`), and field values keyed by field name
(including embroidery enablement and thread color, and material field
selections with their `<name>_colors` companion). Prefilled values SHALL be
validated against the product's options like normal selections.

- **Scenario: Deep link with preselected options**
  - WHEN a visitor opens a product page whose URL query prefills options and
    materials
  - THEN the configurator starts with those selections and the computed price
- **Scenario: Unknown or invalid prefilled values**
  - WHEN a query parameter references an unknown field, option, or material
  - THEN it is ignored and the configurator starts unselected for that part

### No material or colour browsing

The catalog SHALL carry no material or colour facets and no per-material
collections ([ADR 0016](../adr/0016-one-variant-per-configurable-product.md)):
colours and materials are order-line selections, and browsing or filtering
by them is out of scope (owner decision).

Material writes SHALL enqueue no definition sync: nothing native a
generated product carries depends on a material.

### The generated variant

The definition sync SHALL keep exactly one live native variant per generated
product (see the model note) and update it in place; a product with more
than one live variant fails its sync rather than guessing. A definition is
stale while its variant differs from the plan (missing, extra, SKU, name in
any language, price); the configurator lists the differences, and the next
save restores the planned variant.

- **Scenario: Variant price edited on the stock page**
  - WHEN the owner edits the generated variant's price outside the
    configurator
  - THEN the definition shows as stale with a price difference, and the next
    configurator save writes the base price back

### Owner-maintained facets (product type, thread colors)

The Vendure catalog SHALL carry two facets the owner maintains on stock
dashboard pages (ADR 0011 decisions 2 and 3); no sync writes them.

- **Terméktípus** (`babasarok-product-type`, public): one value per product
  type, code = the type id (`racsvedo`, `takaro`, `lepedo`, `parna`,
  `babafeszek`, `zsak`, `kiegeszito`). A product's type is its value on the
  stock product page's Facet Values block (product level, not variants);
  new types are added on the stock Facets page without a deploy. The
  canonical definition carries no `type`.
- **Cérna színek** (`babasarok-thread-color`, private): one value per
  embroidery thread color, code = the color id, name (translatable) = label.
  Each value has the custom fields `hex` (nullable, `#rrggbb`) and `swatch`
  (nullable Asset relation), edited on the stock facet-value page. A value
  with neither is rendered as a neutral chip.

Both facets and their values are owner-maintained on the stock dashboard
(the one-off catalog import seeded the current values; the importers were
removed at cutover).

- **Scenario: Owner adds a product type**
  - WHEN the owner creates a value in the product-type facet
  - THEN it can be assigned to products on the stock product page, with no
    deploy

### Translatable catalog text

Owner-entered catalog text SHALL be translatable (ADR 0011 decision 6):

- Material and color text (label, subtitle, description; color label) is
  stored per language in Vendure translation entities. The materials page
  edits the dashboard's current content language and shows the Hungarian text
  as the placeholder for an untranslated field. A material needs a Hungarian
  label; other languages are optional.
- Definition text (field labels, tooltips, placeholders, suggestion labels,
  choice option labels) is a `LocalizedText`: an object keyed by language code
  with `hu` required and other languages optional. Ids, codes and patterns are
  not text. The configurator edits the current content language and shows the
  Hungarian text as the placeholder; saving a definition without `hu` is
  rejected.
- A generated variant is written with one translation per language of the
  native product's name, and loses the languages the product no longer has.
- Server messages that name a definition field or option use the request
  language.

- **Scenario: Untranslated text falls back to Hungarian**
  - WHEN text is resolved for a language that has no entry for it
  - THEN the Hungarian text is used
- **Scenario: Editing a non-default content language**
  - WHEN the owner switches the content language to English and edits a field
    label
  - THEN only the English entry changes, the Hungarian text shows as the
    placeholder while English is empty, and clearing the English entry
    removes it
- **Scenario: Material translated**
  - WHEN a material is saved with an English label
  - THEN its label resolves in English wherever a buyer-facing text names
    it, next to the Hungarian one

### Definition lifecycle with the native product

The system SHALL delete a product's canonical definition when the native
product behind it is deleted through the stock product list or the API
(ADR 0011 decision 4), so no orphan definition remains whose next sync would
fail. Deleting through the configurator keeps removing both.

- **Scenario: Stock delete of a generated product**
  - WHEN the native product a definition generated is deleted in the stock
    dashboard or via the API
  - THEN the definition is deleted with it, in the same flow
- **Scenario: Configurator delete**
  - WHEN a product is deleted through the configurator
  - THEN both the definition and the native product are removed, as before

### Single save on the product page

The stock product page's action bar SHALL carry one Update button for a
generated product, replacing the stock one (the Enabled switch is kept). It
saves the page form (name, slug, description, enabled …) when that is dirty
and valid, and the configurator editor when it has unsaved changes; each
shows its own errors, and one failing does not stop the other. The
configurator block has no save button of its own (delete and the sync status
remain); on a non-generated product the button
behaves as the stock one. Navigating away or reloading with unsaved
configurator changes asks for confirmation, like the stock form does.

- **Scenario: Rename and configurator edit**
  - WHEN a generated product's name and a configurator field are both
    edited and Update is clicked once
  - THEN both are persisted and the sync starts
- **Scenario: Nothing changed**
  - WHEN neither the page form nor the configurator has changes
  - THEN the Update button is disabled
- **Scenario: Leaving with configurator changes**
  - WHEN a configurator field is edited and not saved
  - AND the user navigates away or reloads the page
  - THEN a confirmation is asked before the changes are discarded

### Sync recovery

The worker SHALL, on start, fail the sync jobs a previous worker left
running and re-queue every definition whose sync is pending or failed
without a queued job. The re-queued sync restarts from zero (the
interrupted transaction rolled back). The failed re-queue self-heals a
failure whose cause a deploy removed: the stored error clears on the next
worker start without a new save. A failure with a surviving cause simply
fails again.
This assumes a single worker. The worker's stop grace period SHALL exceed
Vendure's 20 s shutdown wait so a redeploy defers the running job.

- **Scenario: Worker killed mid-sync**
  - WHEN the worker dies while a sync runs and a worker starts again
  - THEN the leftover running job is marked failed and the definition syncs
    again without a new save
- **Scenario: Pending sync already queued**
  - WHEN a worker starts and a pending definition has a queued job
  - THEN no second job is queued
- **Scenario: Failed sync whose cause a deploy removed**
  - WHEN a worker starts and a failed definition has no queued job
  - THEN the sync is re-queued and, once it succeeds, the stored error clears

### Shop API catalog surface

The system SHALL expose, on the Vendure shop API, everything the storefront
renders for the catalog, without making private data public. The site reads it
with plain query documents validated by zod schemas (`src/lib/catalog/`), over
an injected-`fetch` transport (`src/lib/vendure/`) that sends the request
language as `?languageCode=` (currently `hu`).

- `Product.productDefinition: JSON` — the stored canonical definition
  (`null` for a native product without one), loaded once per request for all
  products of that request. The site validates it with the shared canonical
  schema (`backend/src/shared/product-definition`, imported as
  `@babasarok/product-definition`) and resolves its `LocalizedText`
  with `resolveText`. The configurator adds to the product's one variant,
  read with the stock `product(slug) { variants { id } }`; the page decides
  orderability.
- Ready-made products use the stock `Product.optionGroups` (names and order)
  and each variant's `id`, price, `stockLevel`, `saleableStock` and
  `options { id }`; a basket line reads its variant's
  `options { name group { name } }`. Reading variant options is confined to
  the modules allowlisted in `eslint/variant-option-reads.ts` (ADR 0019).
- `materials` / `material(slug)` — materials with request-language
  `label`/`subtitle`/`description`, thumbnail and colors (`id`, `label`,
  `hex`, `asset`).
- `productGroups` — a projection of the private "Szettek" and
  "Kapcsolódó termékek" child collections: `id` (slug), `kind` (`set` |
  `related`), `label`, `discount` (sets only) and `productIds` (definition
  ids). Groups with fewer than two known members, and sets without a positive
  discount, are omitted. The collections themselves stay private.
- `catalogPromotions` — active, non-exhausted, automatic promotions in the
  request channel (enabled, within their start/end window, without a coupon
  code, global `usageLimit` not reached, excluding customer-group and
  product-set promotions): `id`, localized `name`, `kind` (`percentage` |
  `fixed` | `freeShipping` | `buyXGetY`), `scope` (`item` | `order` |
  `shipping`), `value`, `variantIds`, `facetValueIds` and `conditions`
  (`minimumOrderAmount`, `containsProducts`, `hasFacetValues`, `buyXGetY`).
  Single-item conditions (`minimum = 1`) that overlap the action's targets are
  absorbed into `variantIds`/`facetValueIds` with `conditions: []`. Product
  cards show a sale badge (`−N%` / `−X Ft`) and an "On sale" filter when
  discounted items exist; product pages show a variant-aware sale badge,
  struck-through list price alongside the discounted price, storewide notices
  (unconditional free shipping / fixed order discount), and conditional offer
  callouts (multi-buy, Buy X Get Y, minimum order, cross-sell).
- `threadColors` — the values of the private thread-color facet (`id` = the
  facet value code, `label`, `hex`, `swatch`); the facet itself stays hidden
  from the shop's `facets`.
- The native `Product` custom fields (`shortDescription`, `tagline`, `date`,
  `popularityRank`, `icon`) and `Asset.galleryDescription` are public.

- **Scenario: Popularity order**
  - WHEN products are sorted by popularity
  - THEN ranked products come first by ascending `popularityRank` and
    unranked products follow in their existing order
- **Scenario: Invalid definition**
  - WHEN a response's `productDefinition` does not match the canonical schema
  - THEN the catalog read fails instead of rendering partial data

Out of scope for now: long product and material descriptions.
