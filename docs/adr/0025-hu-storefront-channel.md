# ADR 0025 — The HU storefront on its own channel; the default channel as the admin superset

Status: proposed (2026-12-07; the owner accepted the direction in
[#183](https://github.com/babasarok/babasarok-website/issues/183) — set
`accepted` once this text is reviewed)

Supersedes [ADR 0022](0022-channel-per-market-rollout.md) decision 1's "the
HU storefront is the default channel" and decision 6 ("products and
variants are created only in the default channel") once accepted. ADR 0022's
other decisions carry over; decisions 13 and 14 change as stated below.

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
2. **The default channel is the admin superset.** It keeps everything
   Vendure puts there and serves no storefront:
   - the shop API refuses requests in the default channel;
   - the admin API refuses creating products, variants, promotions, shipping
     and payment methods there (they would reach no storefront), and ADR
     0022 decision 14 already refuses pricing an order outside its channel;
   - its channel settings are not a storefront's: the VAT-mode rate listener
     and the seeds ignore the default channel, so it cannot flip the shared
     zone's rate.
3. **Every order, job and email acts in the order's storefront channel**
   (`orderStorefrontChannel`: its non-default channel). Barion settlement,
   invoicing, the Számlázz.hu IPN and sweep, the GLS poll and the transfer
   details read the order's channel settings, never the job context's.
4. **Products are created in `hu`**; Vendure mirrors them, and every
   variant price, into the default channel. ADR 0022 decision 6's guard flips
   from "only the default channel" to "only `hu`" — creating in `eur` stays
   refused, and adding to EUR stays the storefront card's (ADR 0023). The
   definition sync writes the HU price to `hu` and mirrors it to the default
   channel's row Vendure requires.
5. **ADR 0022 decision 13's creation handler goes** — an EUR-created
   promotion or method in the superset sells nowhere. Its cross-currency
   assignment refusal stays.

## Rollout

Each slice ships on its own; S2 and S3 ship in one deploy (the ship script
deploys the backend and the Worker together).

| #   | Slice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Depends on |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| S1  | **Jobs act in the order's channel** (decision 3): one `orderStorefrontChannel` helper (ADR 0022 decision 14's, replacing Barion's `order.channels.at(0)`); every job and email that reads channel settings or prices uses the order's channel. Correct in today's layout too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | #182       |
| S2  | **Backend dual-running**: a migration creates `hu` (the default row's settings and custom fields, every role's and API key's membership) and copies the default channel's memberships for the catalog, assets, facets, collections, stock locations and payment methods, and its promotions and shipping methods not also in `eur` (EUR ones created before ADR 0022 decision 13), its HUF prices and search rows; orders and customers in no other storefront channel join `hu`. The storefront mapping reads both the default channel and `hu` as HU; the sync writes both rows; seeds create and target `hu`; the creation guard, the storefront dialog and the dashboard extensions know `hu`; the VAT listener ignores the default channel. | S1         |
| S3  | **Site sends the HU token**: both request builders, server-side fetches (sitemap, search index, crawler meta), the contract tests, the checkout helpers; the integration harness's shop sessions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | S2         |
| S4  | **The default channel stops serving**: the shop-API refusal; the admin authoring refusals; the mapping drops the default channel; a re-run of S2's order/customer step for rows placed by stale tokenless clients; decision 13's handler removed; ADR 0022/0023 and specs updated.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | S3 live    |

**Guards for the migration** (S2): an integration test on a seeded catalog
with HU and EUR orders, open baskets and EUR-only promotions asserting each
lands where decision 1–2 say, re-runs are no-ops, and the HU and EUR shop APIs
return the same prices before and after; a rehearsal on a production copy
(`rehearse-one-variant.test.ts`'s pattern).

## Consequences

- The dashboard shows three channels; work happens in `hu` or `eur`. The
  default channel is where every order and product is visible at once.
- The owner switches channel to edit HU-only data, as she already does for
  EUR.
- Remaining uses of the old layout are listed in
  [#183](https://github.com/babasarok/babasarok-website/issues/183) and
  shrink slice by slice.
