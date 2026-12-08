# ADR 0025 — The HU storefront on its own channel; the default channel as the admin superset

Status: proposed (2026-12-07; the owner accepted the direction in
[#183](https://github.com/babasarok/babasarok-website/issues/183) — set
`accepted` once this text is reviewed)

Supersedes [ADR 0022](0022-channel-per-market-rollout.md) decision 1's "the
HU storefront is the default channel", amends decision 9 (the storefront
card manages the HU membership too, for both product kinds) and part of
[ADR 0023](0023-per-market-definition-prices.md) decision 5, once accepted.
ADR 0022 decision 6 stands: products and variants are created only in the
default channel. ADR 0022's other decisions carry over; decisions 13 and 14
change as stated below.

## Context

Vendure's default channel "contains _all_ entities"
([Channels guide](https://docs.vendure.io/guides/core-concepts/channels/)).
ADR 0022 made it the HU storefront, so the superset is also a storefront.
Verified in the installed Vendure 3.8.1 source (paths relative to
`@vendure/core/dist`):

- **Everything created anywhere lands in the default channel and cannot
  leave it.** `ChannelService.assignToCurrentChannel` assigns the active
  and the default channel (`service/services/channel.service.js:94-99`);
  products, variants, facets, collections, assets, promotions, shipping and
  payment methods, stock locations, customers and orders are created through
  it. Removal from the default channel throws
  `items-cannot-be-removed-from-default-channel` (e.g.
  `promotion.service.js:176-179`).
- **An absent `vendure-token` resolves to the default channel**; an unknown
  one throws `ChannelNotFoundError` (`channel.service.js:198-213`). No option
  refuses tokenless requests.
- **Background contexts default to it**: `requestContextService.create`
  without `channelOrToken` (`request-context.service.js:76-78`) and every
  `ScheduledTask` (`scheduler/scheduled-task.js:42-46`).
- **Order pricing uses the request's channel** (`order.service.js:1991-1993`,
  `helpers/order-modifier/order-modifier.js:539-556`) — ADR 0022 decision 14.
- **A channel created through `ChannelService.create` gets the SuperAdmin and
  Customer roles** (`channel.service.js:283-295`); one inserted by SQL does
  not.

Consequences the owner met (the EUR storefront is live): everything made
in the EUR channel shows up in HU; EUR-only gallery images are impossible
(an image added in EUR also lands in HU); and the guards that patch this
(ADR 0022 decisions 6, 13, 14) refuse actions whose reason is the layout,
not her intent. The owner has already been confused by those refusals.

## What matters (ranked)

1. **What the owner edits in a storefront's channel changes that storefront
   only.**
2. **No storefront ever sells from the superset**: a missing or wrong token
   fails instead of pricing from the mixed default channel.
3. **Live HU and EUR shopping keeps working through the move** — open
   baskets, order history, prices, promotions and delivery methods.
4. **Follow Vendure's convention** rather than guard against it.
5. Smallest change that achieves 1–4.

## Options

- **A. Do nothing** — keep ADR 0022's layout with decisions 13 and 14.
  Fails 1 (EUR edits still land in HU; EUR-only images impossible) and the
  owner's confusion stays.
- **B. Hide the superset behind more guards** — e.g. remove every
  EUR-created entity type from the default channel. Fights Vendure on every
  channel-aware type (assets, facets, collections, customers…), and the
  dashboard's admin removal paths refuse it; fails 4.
- **C. HU on its own named channel; the default channel is the admin
  superset no storefront uses (chosen).** Vendure's guide layout for shops
  sharing inventory. Costs a live-data migration and the site, job and test
  changes below.

## Decision

1. **The HU storefront is the named channel `hu`**, with a committed,
   non-secret token (`STOREFRONTS.hu.channel` in
   `backend/src/shared/storefront.ts`; browsers send it anyway, and HU is
   never dark). HUF, `pricesIncludeTax`, the `babasarok-default` zones and
   the HU settings (VAT mode, production days, bank account) live on `hu`.
   EUR stays the named channel `eur`.
2. **The default channel is the admin superset, where the owner manages
   products and orders.** It keeps everything Vendure puts there and serves
   no storefront. Edits to shared records — product and variant fields,
   translations, stock, existing promotions and methods, orders, customers —
   work there, since the shops read the same records. What would reach no
   shop is refused, never silently accepted, and the refusal says why and
   where to do it instead:
   - the shop API refuses requests in the default channel;
   - creating promotions, shipping and payment methods, stock locations and
     draft orders, and duplicating them — they would exist in the default
     channel only. The catalog is created there instead: products of both
     kinds, their variants, assets and option groups (decision 4), facets,
     facet values and collections, and their duplicates. Adding a product
     to a storefront brings its assets and option groups along; facets and
     collections reach a storefront through the stock "assign to channel"
     action, and the shop API shows a product's facet values only in the
     channels they are in. A library asset joins every storefront channel
     when it is created, since the shop API shows a product's photos only
     in the channels the asset is in;
   - changing a variant's price there, since no shop reads the default
     channel's prices. With the default channel active the variant page
     shows no price; ready-made prices are set on the product page's
     "Áruházak" card (decision 6), configurator prices in the definition
     editor;
   - changing the default channel's own storefront settings (currencies,
     prices including tax, zones, stock settings, custom fields such as the
     VAT mode, production days and bank account), since each shop reads its
     own channel's. Its languages stay editable: catalog translations are
     edited there;
   - ADR 0022 decision 14 already refuses pricing an order outside its
     channel, and the VAT-mode rate listener and the seeds ignore the
     default channel, so it cannot flip the shared zone's rate.
3. **Every order, job and email acts in the order's storefront channel**
   (`orderStorefrontChannel`: its non-default channel). Barion settlement,
   invoicing, the Számlázz.hu IPN and sweep, the GLS poll and the transfer
   details read the order's channel settings, never the job context's.
4. **Products of both kinds are created only in the default channel.** A
   guard refuses `createProduct`, `createProductVariants`,
   `createProductDefinition` and product duplication in every other
   channel, pointing to the default channel; the stock
   `assignProductsToChannel` / `assignProductVariantsToChannel` mutations
   stay refused for every target channel except the default one. A new
   product is in no storefront: it joins HU and EUR only through the
   product page's "Áruházak" card (decision 6), and a variant created later
   on a product already in storefronts joins no storefront until the owner
   adds it there — a blocking event handler removes Vendure's automatic
   copies from every storefront channel inside the creating transaction,
   and a failed removal fails the creation. The definition sync runs in the default channel: it
   writes the generated variant's default-channel price row with the HU
   price (the reference row) and rewrites the price row of every storefront
   the product and its variant are in from the definition, never adding or
   removing memberships. The staleness check compares the default-channel
   row plus every storefront price row the variant has, so a hand-edited HU
   or EUR price shows as drift.
5. **ADR 0022 decision 13's creation handler goes** — an EUR-created
   promotion or method in the superset sells nowhere. Its cross-currency
   assignment refusal stays.
6. **The "Áruházak" card manages both storefronts for both product kinds.**
   It lists one row per storefront (HU and EUR), and its actions work
   whichever dashboard channel is active — they run in the default
   channel's context internally, because Vendure only assigns entities the
   active channel can see. On a ready-made product "Hozzáadás…" asks for a
   price per missing variant in that storefront's currency
   (`addProductToStorefront`), "Árak módosítása…" edits the existing prices
   per storefront, and "Eltávolítás…" — behind a confirmation dialog —
   takes the product and its variants out of that storefront, deleting its
   price rows. On a configurator product "Hozzáadás" adds the product at
   the definition's own prices (`assignConfiguratorToStorefront`; HU is
   always complete, EUR stays disabled while any EUR amount is missing,
   naming them), and "Eltávolítás…" takes it out behind the same
   confirmation. Removal is one kind-agnostic mutation,
   `removeProductFromStorefront`. This supersedes ADR 0023 decision 5's
   "changing an existing price is the stock per-channel price editor's
   job".

## Rollout

One PR, one deploy (the ship script deploys the backend, then the Worker).
The site's cache turns over within 60 seconds, so no transitional code keeps
the default channel serving: until the new Worker is live, and in tabs still
running the old script, tokenless HU requests are refused. The refusal is not
a 401/403 or `FORBIDDEN`/`UNAUTHORIZED` error, so an old basket client keeps
its session token (`src/lib/basket/tokenRejection.ts`) and recovers on reload.

The PR contains:

- **Jobs act in the order's channel** (decision 3): one
  `orderStorefrontChannel` helper (ADR 0022 decision 14's, replacing
  Barion's `order.channels.at(0)`); every job and email that reads channel
  settings uses the order's channel.
- **A migration** creates `hu` (the default row's settings and custom fields,
  every role's and API key's membership) and copies the default channel's
  memberships for the catalog, assets, facets, collections, stock locations
  and payment methods, and its promotions and shipping methods not also in
  another channel (EUR ones created before ADR 0022 decision 13), its HUF
  prices and search rows; orders and customers in no other channel join
  `hu`. On a fresh database it finds no default channel and does nothing;
  the boot seed creates `hu`.
- **Backend**: the storefront mapping reads `hu`; the definition sync runs
  in the default channel and writes the storefront rows of every storefront
  the product is in; the creation guard allows only the default channel;
  the storefront card and the dashboard extensions handle HU like EUR; the
  VAT listener ignores the default channel; the default channel's refusals
  (decision 2) and the variant page's price block there; decision 13's
  handler removed.
- **Site**: both request builders and the server-side fetches (sitemap,
  search index, crawler meta) send the HU token; contract tests, checkout
  helpers and the integration harness's shop sessions too.
- **Docs**: ADR 0022 and 0023, the specs.

**Guards for the migration**: an integration test on a seeded catalog
with HU and EUR orders, open baskets and EUR-only promotions asserting each
lands where decision 1–2 say, re-runs are no-ops, and the HU and EUR shop APIs
return the same prices before and after; a rehearsal on a production copy
(`rehearse-one-variant.test.ts`'s pattern).

## Consequences

- The dashboard shows three channels. The owner creates the catalog in the
  default channel, where everything is visible at once: she adds each
  product to its shops on the "Áruházak" card, which also sets the
  ready-made prices, and assigns facets and collections to the shops with
  the stock "assign to channel" action.
- She switches to `hu` or `eur` to create promotions and methods, to modify
  an order, or to edit a storefront's settings; the refusal in the default
  channel tells her where.
- Remaining uses of the old layout are listed in
  [#183](https://github.com/babasarok/babasarok-website/issues/183).
