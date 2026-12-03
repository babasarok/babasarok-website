# ADR 0022 — Channel per market: the multi-market rollout architecture

Status: proposed (2026-11-29; revised 2026-12-03 after the pricing and
money audits)

Part of epic 9 (expand to Slovakia; Italy-type follow-on countries
expected). The owner's decisions this builds on are recorded in
[ADR 0021 §9](0021-barion-payment-integration.md) (2026-11-22) and the
[roadmap's epic 9 notes](../roadmap.md#epic-9-design-notes-multi-market-tax--pricing).
This document records the architecture decision, the verified mechanics it
stands on, and the rollout slices. Per-market prices in the canonical
definition and the market assignment of products are
[ADR 0023](0023-per-market-definition-prices.md).

Evidence base, gathered 2026-11-27 to 2026-12-03: the installed Vendure
3.8.1 source (cited file:line), the repo's pricing, sync, VAT, invoicing
and money code (audited 2026-12-03), the Vendure Channels and Taxes guides
(docs.vendure.io), Slovak VAT rates (slovensko.sk, vattools.com) and the
EU OSS scheme pages (vat-one-stop-shop.ec.europa.eu, NAV booklets).

## Context

Today the shop is one channel: the Vendure default channel with HUF,
`pricesIncludeTax`, the HU zone as both default zones, and HU delivery
methods. The site sends no `vendure-token` (`src/lib/vendure/transport.ts`,
`src/lib/basket/api.ts`), so every request lands in the default channel.
Epic 7's Barion work has landed (ADR 0021): the deposit is a
shipping-method custom field (single source, 0 = full prepay), and the
payment handler takes the currency from the order. The seller is VAT
exempt (alanyi adómentes): `vatMode` is a channel custom field defaulting to
`aam` (`backend/src/vendure-config.ts`, `backend/src/plugins/tax/vat-mode.ts`);
the owner switches a channel to `standard` in its settings, and each order
records the mode it was placed under.

Configurable products price entirely from their canonical definition:
`calculateUnitPrice` passes the variant's own price through only for
definition-less (ready-made) products
(`backend/src/plugins/pricing/pricing-strategy.ts`); the definition's
amounts — base price, choice/toggle/input surcharges, the per-product
material surcharges, embroidery flat or per-word — are one HUF value set
in a JSONB column with no market dimension. The generated variant's price
is display data only (`backend/src/plugins/product/single-variant.ts`).

ADR 0021 §9 fixed the multi-market constraints with the owner: currency
always comes from order data (hardcoding HUF is not tolerated), EUR gets
2-decimal precision, EUR prices are issued manually per product with values
chosen independently of HUF, a second channel shares the default channel's
products, language follows the browser locale while **currency/channel
follows the user's location** (Cloudflare geo is already in the request).

## Priorities (ranked)

1. **Buyer pays the authored gross price.** The owner sets exact consumer
   prices per price list; a price that drifts with a VAT-rate difference is
   a pricing distortion, not a rounding note.
2. **Countries that share prices share one price list.** Italy with the
   same EUR prices as Slovakia must not mean a second copy of every price.
3. **Per-country scope where buyers see it**: delivery methods (own names,
   fees, deposit values) and the VAT a country's law requires.
4. **No bespoke branching inside core pricing or payment logic.** ADR 0021
   made the payment handler currency-agnostic by construction; the same bar
   applies to pricing.
5. **Smallest change wins.**

## Options

### A. Do nothing / not now

The shop keeps selling to Hungary only. Rejected: epic 9 is the owner's
goal; the decisions feeding it are already made.

### B. One channel for every EU country, regardless of price

One new channel carries all foreign sales. As a permanent rule it fails:
a channel pins exactly one currency, one price list (`ProductVariantPrice`
rows and our definition amounts) and one promotion set, so prices or
promotions that differ between countries could only be expressed with
bespoke per-country branching inside pricing (fails priority 4). As a
_starting point_ it is exactly option D with one market — see the
decision.

### C. One channel per country

Each country gets its own channel. Rejected: countries sharing prices
(Slovakia and Italy in EUR) would each carry a full copy of every price,
kept equal by hand (fails priority 2).

### D. One channel per market (recommended)

A **market** is the set of countries that share a currency, a price list
and promotions; each market is one channel. The catalog is shared: every
variant stays assigned to the default channel and is assigned to market
channels, which carry their own `ProductVariantPrice` rows for ready-made
products; configurable products carry per-market amounts in their
definition (ADR 0023). This is Vendure's documented "multiple shops sharing
inventory" pattern (Channels guide, Use cases).

What differs between countries _inside_ a market is handled with Vendure's
own extension points, each written when a market first needs it:

- **Delivery per country:** a shipping eligibility checker "destination
  country is in [...]" (`ShippingEligibilityChecker`,
  `backend/node_modules/@vendure/core/dist/config/shipping-method/shipping-eligibility-checker.d.ts`)
  gives each country its own methods — names, fees and deposits, the
  deposit staying the method's single source (ADR 0021).
- **VAT per country** once a multi-country market leaves the exemption:
  `AddressBasedTaxZoneStrategy` picks the destination's zone, and a custom
  `ProductVariantPriceCalculationStrategy`
  (`catalogOptions.productVariantPriceCalculationStrategy`,
  `vendure-config.d.ts:893`) keeps the authored gross fixed in every zone,
  extracting each country's own rate. The default strategy would instead
  re-derive the net at the channel default zone's rate and add the
  destination rate on top (`default-product-variant-price-calculation-strategy.js`),
  so a 100 € price authored under 23% would charge an Italian buyer
  100/1.23×1.22 = 99.19 € — the fixed-gross strategy is what keeps
  priority 1. Configurable lines already price through our own
  `ServerPricingStrategy`.

## Decision

1. **One channel per market; markets map countries. Start with one EU
   market.** The first foreign market is a neutral **EU market** priced in
   EUR (not named after a country); Slovakia is its only country at
   launch, and further EU countries join it as a geo-map entry, a delivery
   setup and translations — no new channel. The pivot, when one EU price
   list stops being sufficient for a country (diverging prices, its own
   promotions, another currency), is splitting that country out into its
   own market: a new channel plus a price copy; nothing in the EU market
   changes. Markets are provisioned as generic data — code, currency,
   countries, zone, delivery seed, geo-map entries — never SK-hardcoded.
   The provisioning bootstrap (S1) takes a market record.
2. **Market prices live where each product kind prices from; no price
   sync.**
   - **Configurable products:** per-market amounts inside the canonical
     definition — ADR 0023.
   - **Ready-made products:** Vendure's native per-channel
     `ProductVariantPrice` rows, entered when the product is added to a
     market — ADR 0023.
   - **Shipping fees, deposits, set promotions, the free-shipping
     threshold:** one scalar per Vendure object, scoped by channel — each
     market gets its own shipping methods and promotions, no code.

   `syncPricesAcrossChannels` stays off (prices diverge per market by owner
   decision). The definition sync writes only the default channel's row in
   the default currency and leaves market rows alone (verified:
   `jobContext()` builds a default-channel context;
   `ProductVariantService.update` writes `ctx.channelId` only). No custom
   `ProductVariantPriceSelectionStrategy` fallback between channels —
   selection stays Vendure's default (channel first, then currency).

3. **VAT stays a manual owner switch.** Every channel starts on the AAM
   exemption (the `vatMode` default). Leaving the exemption is a manual act:
   either the owner switches a channel to `standard` in its settings, or the
   whole shop's Számlázz.hu account switches to another still-exempt
   company (an environment change — one account for the whole shop,
   `SZAMLAZZ_AGENT_KEY`/`SZAMLAZZ_INVOICE_PREFIX`). When the switch is due
   (the €10,000 EU-wide distance-selling threshold, the exemption's reach)
   is the owner's and the accountant's call, and its shape can change at
   any time — so no code anticipates it beyond making the switch itself
   work. The standard rate per country is **one hardcoded country → rate
   map** as the single source: the setup plugin seeds (and force-repairs)
   one TaxRate per zone from it, and every consumer reads the rate through
   Vendure's tax machinery for the channel's default tax zone — product
   lines, the shipping calculator and the invoice fallback for lines
   without tax lines (deposit, refund corrections) — so all three agree by
   construction (S1b, PR #145). While a market has one country, its default
   zone is that country's; the per-country VAT tools of option D are
   written when a multi-country market leaves the exemption. B2C-only
   means no reverse charge, no VAT-number validation, no B2B checkout
   fields.
4. **Dark markets before go-live.** The `Channel` entity has no `enabled`
   flag (verified); a channel is dark because nothing references it. Dark
   = the site never sends its token and no market prices exist (no
   market variant rows — `getProductVariantPrices` filters strictly by the
   active channel, no fallback — and no market amounts in the
   definitions), and optionally an env-gated guard rejects the token's
   shop-API requests until go-live.
5. **Products and variants are created only in the default channel.**
   Vendure always assigns a newly created Product/Variant to the default
   channel too and writes a default-channel price row with the same
   numeric value (verified in `ProductVariantService.create`; the Channels
   guide carries the same caution). A guard refuses product and variant
   creation in a market channel's context (ADR 0023), so this is a check,
   not a convention.
6. **Stock is per-variant, global across channels.** A unit is buyable from
   any market; allocation is shared. Conscious, not accidental.
7. **The selection seam:** language follows the browser locale / URL path;
   the market follows the visitor's country (Cloudflare geo on first visit,
   mapped country → market, unmapped countries → the HU market) with a
   visible market switcher that **forces** an override; the choice persists
   in a cookie re-readable server-side. Two independent axes, per ADR
   0021 §9.
8. **Money is stored in each currency's minor units, interpreted per
   currency at every boundary.** HUF stays whole forints (no stored value
   is rescaled), EUR is stored in cents. Vendure's `MoneyStrategy` has one
   process-global `precision` that is only a UI hint — "changing the
   precision has no effect on the stored value"
   (`money-strategy.d.ts:28-33`); server rounding goes through `round()`,
   never `precision` (`common/round-money.js`), and no per-currency hook
   exists. So one shared helper — the currency's decimal digits, HUF 0 and
   ISO 4217 otherwise, the rule `src/lib/basket/money.ts` already applies —
   converts and formats at every display and external boundary, always
   from the order's or price row's currency. This refines ADR 0021 §9's
   "the money strategy becomes currency-aware": the outcome (HUF 0, EUR 2,
   no rescale) stands, but it is reached at the boundaries, not in the
   strategy.

## Verified mechanics (ground truth)

- `ProductVariantPrice` is `(variant, channelId, currencyCode)`.
  `DefaultProductVariantPriceSelectionStrategy` filters the variant's rows
  by `ctx.channelId`, then finds by `ctx.currencyCode`;
  `ProductPriceApplicator.applyChannelPriceAndTax` applies the selected row.
- Assigning a variant to a channel copies its current price:
  `assignProductVariantsToChannel` writes `price × priceFactor` into the
  target channel in the target's default currency
  (`product-variant.service.js:701-714`) — a 15 000 HUF variant gets an EUR
  row of 15 000. ADR 0023 guards this path.
- Channel selection is per request: `RequestContextService.getChannelToken`
  reads the header or query named by `apiOptions.channelTokenKey`
  (default `vendure-token`); an unknown or absent token falls back to the
  default channel.
- Prices are not synchronized across channels by default
  (`ProductVariantPriceUpdateStrategy`).
- The default `TaxZoneStrategy` uses the channel's default tax zone;
  `AddressBasedTaxZoneStrategy` is the documented opt-in.
- The stock dashboard formats and parses every amount with the global
  precision (`@vendure/dashboard/src/lib/hooks/use-local-format.ts:28-56`,
  `components/data-input/money-input.tsx:24-41,90-108`); the app-wide
  format bridge overrides `@vendure-io/ui`'s currency-derived fallback
  (`lib/providers/format-bridge.tsx:18-25`). An EUR row of 1999 shows as
  €1,999 at precision 0.
- Slovakia VAT 2026: 23% standard, 19% and 5% reduced (slovensko.sk).
- Distance selling: one EU-wide €10,000 yearly threshold covers all
  intra-EU distance sales of goods to consumers (3,100,000 Ft for a
  Hungarian seller). Below it the Hungarian rules apply; above it the
  destination country's VAT is due, declared through the Union OSS scheme
  registered with NAV (vat-one-stop-shop.ec.europa.eu; NAV booklet 98).
- Barion takes decimal amounts per currency (EUR two digits, HUF none —
  `docs/barion-api.md`); the Számlázz.hu Agent takes document amounts in
  the document's units and does no arithmetic (`docs/szamlazz-api.md`).
  Our Számlázz.hu IPN and document-query parsing accept whole numbers only
  (`backend/src/plugins/invoicing/reconciliation.ts`,
  `szamlazz-http-agent.ts`) — EUR amounts would be dropped today.

## Rollout plan

Slices; each shippable on its own. S0a precedes any EUR amount; S3 builds
on the checkout the Barion work reworked.

- **S0a — the currency helper and our own surfaces**: the shared
  currency-digits helper (a small workspace package so the site, backend
  and dashboard patch share one rule); order/transfer/alert emails, the
  audit log, the order-lifecycle and definition dashboard extensions
  format from the order's or row's currency; `ForintMoneyStrategy` stops
  standing in for a currency model.
- **S0b — the stock dashboard patch**: `useLocalFormat`, `MoneyInput` and
  the format bridge use the value's currency digits (HUF 0, EUR 2), so
  EUR 19.99 displays and enters correctly while HUF stays whole.
- **S0c — payment and invoicing currency**: Barion start, items, alerts and
  refunds convert minor units to the currency's decimal amount; the
  invoice XML carries the order's currency; an issued document records its
  currency; IPN and document-query amounts parse as decimals and convert to
  the order's minor units. Live-verified against the Barion sandbox (needs
  the EUR wallet account) and the Számlázz.hu test account.
- **S1b — the rate map** (PR #145): `{ HU: 27 }` replaces the HU constant;
  seeding and the runtime lookups as decision 3.
- **S1 — EU market provisioning (dark)**: the market record, the SK zone
  and country, the channel (EUR, `pricesIncludeTax: true`, `vatMode` `aam`,
  token, languages sk/en), the SK rate-map entry and TaxRate, the delivery
  seed for the market (own names, fees, deposit values). No prices; nothing
  references the token.
- **S2 — per-market prices**: ADR 0023's slices.
- **S3 — site market selection**: country → market from Cloudflare geo with
  a forced switcher, cookie-persisted, re-readable server-side;
  `vendure-token` plumbing through the transport, the basket API and the
  catalog store (a market switch resets the in-memory catalog store);
  market-aware price formatting in the configurator; language stays
  independent of market.
- **S4 — delivery for SK**: MyGLS SK account behind the GLS plugin's
  env-backed accounts (ADR 0020); the market's methods carry the deposit
  field from day one; the per-country eligibility checker lands when the
  market gains a second country; parcel-shop picker slice if wanted at
  launch.
- **S5 — go-live operations**: Barion EUR wallet account (ADR 0021 §9); the
  EU market's deposit value (owner decision); the S0c live runs.
- **S6 — translations**: the sk locale — UI strings, buyer-visible refusal
  wordings, catalog text (per docs/agents/catalog-translations.md),
  order-email templates.
- **S7 — rehearsal & go-live**: fresh backend + site builds, E2E on the
  preview (prod DB copy, so the dark market rehearses for real), then
  prod: populate prices → flip the site to send the token → probe the shop
  API per channel.

A follow-on country with the same prices (Italy) joins the EU market: its
rate-map and geo-map entries, its delivery methods behind the per-country
checker, its S6 translations; the per-country VAT tools of option D only
once the market leaves the exemption.

## Open questions

- **Which countries map to the EU market at launch** — Slovakia only, with
  every other country on the HU market, or more EU countries from day one
  (each needs delivery and its language)?
- **Guard** — the env-gated dark-market guard: wanted, or is "no prices +
  unexposed token" enough while dark?
- **EU market deposit value** — the HU rule is 6 000 Ft; the EUR rule is
  the owner's to set (ADR 0021 §9).
- **When the VAT switch is due** — the €10,000 threshold and whether the
  exemption reaches the SK sales; SK consumer-documentation requirements
  (language, proof of purchase). The owner's accountant answers; the code
  does not depend on it.
- **Dashboard patch import** — whether the patched dashboard source can
  import the shared currency helper from a workspace package (S0b
  verifies; fallback: the helper inlined into the patch, guarded by a test
  comparing both).
