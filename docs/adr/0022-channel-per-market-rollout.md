# ADR 0022 — Channel per market: the multi-market rollout architecture

Status: proposed (2026-11-29; revised 2026-12-03 after the pricing audit)

Part of epic 9 (expand to Slovakia; Italy-type follow-on markets expected).
The owner's decisions this builds on are recorded in
[ADR 0021 §9](0021-barion-payment-integration.md) (2026-11-22) and the
[roadmap's epic 9 notes](../roadmap.md#epic-9-design-notes-multi-market-tax--pricing).
This document records the architecture decision, the verified mechanics it
stands on, and the rollout slices.

Evidence base, gathered 2026-11-27 to 2026-12-03: the installed Vendure
source (cited file:line), the repo's pricing, sync, VAT and invoicing code
(audited 2026-12-03), the Vendure Channels and Taxes guides
(docs.vendure.io), Slovak VAT rates (slovensko.sk, vattools.com) and the
EU OSS scheme pages (vat-one-stop-shop.ec.europa.eu, NAV booklets).

## Context

Today the shop is one channel: the Vendure default channel with HUF,
`pricesIncludeTax`, the HU zone as both default zones, and HU delivery
methods. The site sends no `vendure-token` (`src/lib/vendure/transport.ts`,
`src/lib/basket/api.ts`), so every request lands in the default channel.
Epic 7's Barion work has landed (ADR 0021): the deposit is a
shipping-method custom field (single source, 0 = full prepay), and the
payment handler is currency-agnostic by construction. The seller is VAT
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
2-decimal precision (currency-aware money strategy before any SK work), EUR
prices are issued manually per product with values chosen independently of
HUF, a second channel shares the default channel's products, language
follows the browser locale while **currency/channel follows the user's
location** (Cloudflare geo is already in the request).

## Priorities (ranked)

1. **Buyer pays the authored gross price in every market.** The owner sets
   exact consumer prices per market; a price that drifts with the VAT-rate
   difference is a pricing distortion, not a rounding note.
2. **Per-market scope for the things buyers experience**: delivery methods
   (own names, fees, deposit values), promotions, and which products a
   market sees.
3. **No bespoke branching inside core pricing or payment logic.** ADR 0021
   made the payment handler currency-agnostic by construction; the same bar
   applies to pricing.
4. **The next market after Slovakia stays cheap** — translations, an
   account, a data copy; not a redesign.
5. **Smallest change wins** — the virtue roadmap option 1 was credited for.

## Options

### A. Do nothing / not now

The shop keeps selling to Hungary only. Rejected: epic 9 is the owner's
goal; the decisions feeding it are already made.

### B. A generic EU channel next to the HU channel, markets distinguished by zones

The HU channel stays as-is; one new channel carries every EU market, with
`AddressBasedTaxZoneStrategy` picking the tax zone from the shipping
address and per-zone TaxRate rows (SK 23%, IT 22%, …). Smallest change —
but it fails the ranked priorities:

- **Fails priority 1 (the decisive one, verified mechanics).** With
  `pricesIncludeTax`, when the active tax zone differs from the channel's
  default zone, `DefaultProductVariantPriceCalculationStrategy.calculate`
  (backend/node_modules/@vendure/core/dist/config/catalog/
  default-product-variant-price-calculation-strategy.js) re-derives the net
  price from the gross using the **channel default zone's** rate, and the
  active zone's rate then applies on top. A 100 € price authored under the
  channel default zone's 23% is charged to an Italian buyer (22%) as
  100/1.23×1.22 = 99.19 €. EU VAT rates differ by design, so _no_ choice of
  default zone keeps every market on the authored price; compensating each
  market's authored price by its rate difference reintroduces exactly the
  HUF coupling ADR 0021 killed. And the drift is buyer-visible: catalog and
  basket prices render before any address exists (zone fallback = channel
  default), then change at checkout. While every channel is VAT exempt the
  drift is latent (no rate to extract); it surfaces the day a market
  leaves the exemption, and a channel model chosen now would have to be
  unpicked then.
- **Fails priority 2.** Tax rates are zone-based data, but delivery
  methods, promotions and product visibility are channel-assigned. One EU
  channel means one method set — the deposit ADR 0021 slice 2 just moved
  onto the shipping-method custom field (single source) cannot vary per
  market without branching inside the method's own data, and per-market
  method names (a stated requirement) need eligibility branching per
  address. Szett promotions likewise.
- **Fails priority 4** for every added market that shares none of the
  above.

**Kept in the back pocket, narrowly scoped:** a fallback EU channel for
_tail_ markets (e.g. Austria, Romania — sell anywhere, accept a conscious
±3% price drift on authored EUR prices). Viable only as an owner-signed-off
acceptance of the drift, never for a market with exact consumer prices.

### C. One channel per market (recommended)

Each market gets its own channel (SK first, IT next), pinning currency, tax
zone, delivery methods, promotions and product visibility. The catalog is
shared: every variant stays assigned to the default channel and is assigned
to sub-channels, which carry their own `ProductVariantPrice` rows for
ready-made products; configurable products carry per-market amounts in
their definition (decision 2). This is
Vendure's documented "multiple shops sharing inventory" pattern (Channels
guide, Use cases) and its "region-specific stores" use case; per-channel
pricing is the documented price model (a `ProductVariantPrice` per channel
the variant is assigned to).

Passes the priorities: the buyer always pays the authored gross
(`activeTaxZone == channel.defaultTaxZone` always holds, so extraction is
pure invoice bookkeeping); delivery, promotions, deposit values and
visibility scope per channel with zero branching; the next market is
config data + a price copy + translations; the price-selection machinery
stays untouched.

## Decision

1. **One channel per market.** Provisioned as generic per-market data —
   country, zone, rate-map entry, currency, delivery seed, geo-map entry — never
   SK-hardcoded. The provisioning bootstrap (S1) takes a market record.
2. **Market prices live where each product kind prices from; no price
   sync.**
   - **Configurable products:** per-market amounts inside the canonical
     definition (base price, every field surcharge, material surcharges,
     embroidery), selected by the order's channel in the server pricing.
     Native EUR variant rows alone cannot do this — the configured line
     never reads them.
   - **Ready-made products:** Vendure's native per-channel
     `ProductVariantPrice` rows, edited in the stock dashboard.
   - **Shipping fees, deposits, set promotions, the free-shipping
     threshold:** one scalar per Vendure object, scoped by channel — each
     market gets its own shipping methods and promotions, no code.

   `syncPricesAcrossChannels` stays off (prices diverge per market by owner
   decision). The definition sync writes only the default channel's row in
   the default currency and leaves sub-channel rows alone (verified:
   `jobContext()` builds a default-channel context;
   `ProductVariantService.update` writes `ctx.channelId` only). When two
   markets share the same EUR values, the price set is **copied** between
   markets; divergence later is an edit on one side. No custom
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
   work in every channel. The standard rate per market is **one hardcoded
   country → rate map** (`{ HU: 27, SK: 23 }`) as the single source: the
   setup plugin seeds (and force-repairs, as it does for HU today) one
   TaxRate per market zone from it, and every consumer reads the rate
   through Vendure's tax machinery for the channel's default tax zone —
   product lines already do (`VatModeTaxLineCalculationStrategy` applies
   the zone's TaxRate); the shipping calculator and the invoice fallback
   for lines without tax lines (deposit, refund corrections) move off the
   `HU_STANDARD_VAT_PERCENT` constant onto the same lookup, so all three
   agree by construction. A unit test fails when a seeded market has no
   map entry. B2C-only means no reverse charge, no VAT-number validation,
   no B2B checkout fields (the B2B concern was already dropped in ADR
   0021's work).
4. **Dark channels before go-live.** The `Channel` entity has no `enabled`
   flag (verified); a channel is dark because nothing references it. Dark
   = the site never sends its token, no SK prices exist (no sub-channel
   variant rows — `getProductVariantPrices` filters strictly by the active
   channel, no fallback — and no SK amounts in the definitions), and
   optionally an env-gated guard rejects the token's shop-API requests
   until go-live.
5. **The sub-channel creation trap is a rule, not a caution.** Vendure
   always assigns a newly created Product/Variant to the default channel
   too and writes a default-channel price row with the same numeric value
   (verified in `ProductVariantService.create`; the Channels guide carries
   the same caution). Variants are therefore created only in the default
   channel context (the stock dashboard works there today); sub-channel
   price rows are added separately afterwards.
6. **Stock is per-variant, global across channels.** A unit is buyable from
   any market; allocation is shared. Conscious, not accidental.
7. **The selection seam:** language follows the browser locale / URL path;
   market follows the user's location (Cloudflare geo on first visit) with
   a visible market/currency switcher that **forces** an override; the
   choice persists in a cookie re-readable server-side. Two independent
   axes, per ADR 0021 §9.

## Verified mechanics (ground truth)

- `ProductVariantPrice` is `(variant, channelId, currencyCode)`.
  `DefaultProductVariantPriceSelectionStrategy` filters the variant's rows
  by `ctx.channelId`, then finds by `ctx.currencyCode`;
  `ProductPriceApplicator.applyChannelPriceAndTax` applies the selected row
  (and re-extracts tax as described in option B when the active zone
  differs from the channel default).
- Channel selection is per request: `RequestContextService.getChannelToken`
  reads the header or query named by `apiOptions.channelTokenKey`
  (default `vendure-token`); an unknown or absent token falls back to the
  default channel.
- Prices are not synchronized across channels by default
  (`ProductVariantPriceUpdateStrategy`); syncing same-currency prices is
  the opt-in we deliberately do not enable.
- The Taxes guide's default `TaxZoneStrategy` uses the channel's default
  tax zone; `AddressBasedTaxZoneStrategy` is the documented opt-in
  exception — channel-per-market stays on the default path.
- Channel → API: the `vendure-token` header selects a channel (Channels
  guide).
- Slovakia VAT 2026: 23% standard, 19% and 5% reduced (slovensko.sk; the
  23%/19%/5% structure effective since 2025).
- Distance selling: one EU-wide €10,000 yearly threshold covers all
  intra-EU distance sales of goods to consumers (3,100,000 Ft for a
  Hungarian seller). Below it the Hungarian rules apply; above it the
  destination country's VAT is due, declared through the Union OSS scheme
  registered with NAV (vat-one-stop-shop.ec.europa.eu; NAV booklet 98).
- Repo VAT and invoicing hardcoding (2026-12-03): `vatPercentFor` returns
  the HU 27% constant under `standard`
  (`backend/src/plugins/tax/vat-mode.ts`); the invoice XML always writes
  `<penznem>Ft</penznem>`
  (`backend/src/plugins/invoicing/invoice-xml.ts`); Barion's amount
  precision reads the one process-global `MoneyStrategy`
  (`backend/src/plugins/barion/barion.service.ts`).

## Rollout plan

Slices in order; each shippable on its own. S3 builds on the checkout the
Barion work reworked (the wizard and `src/lib/basket/api.ts`); S0 is a
precondition for S2's EUR rows.

- **S0 — currency-aware money**: the money strategy per currency (HUF 0
  digits, EUR 2), never rescaling HUF storage — verify the installed
  strategy's semantics first; Barion's amount precision follows the order's
  currency; the invoice XML writes the order's currency instead of `Ft`.
- **S1 — SK channel provisioning (dark)**: SK zone, SK country membership,
  the channel (EUR, `pricesIncludeTax: true`, `vatMode` `aam`, token,
  languages sk/en) — idempotent bootstrap from a market record, plus the
  delivery-method seed for the SK channel (own names, fees, deposit
  values), and the SK zone's TaxRate seeded from the rate map (decision 3).
  No price rows; nothing references the token.
- **S1b — the rate map** (can land before S1): `{ HU: 27 }` replaces
  `HU_STANDARD_VAT_PERCENT`; the setup plugin seeds and force-repairs the
  HU TaxRate from it; the shipping calculator and the invoice fallback read
  the channel default tax zone's TaxRate instead of the constant; the
  map-coverage unit test. HU behavior is unchanged; S1 adds the SK entry.
- **S2 — per-market prices**: a per-market amount set in the canonical
  definition (schema, configurator editor, server pricing selecting by
  the order's channel, the copy-between-markets action), its own design
  pass before code; then the owner populates the definitions, the
  ready-made variants' SK rows, and the SK promotions (set discounts, the
  free-shipping threshold). The default-channel creation rule ships as
  owner guidance.
- **S3 — site channel selection**: market from Cloudflare geo with a forced
  switcher, cookie-persisted, re-readable server-side; `vendure-token`
  plumbing through the transport, the basket API and the catalog store;
  language stays independent of market.
- **S4 — delivery for SK**: MyGLS SK account behind the GLS plugin's
  env-backed accounts (ADR 0020); the SK methods carry the deposit field
  from day one; parcel-shop picker slice if wanted at launch.
- **S5 — payments & invoicing**: Barion EUR wallet account (operational
  checkbox, ADR 0021 §9); the SK deposit value (owner decision); a EUR
  invoice issued end to end against the Számlázz.hu test account.
- **S6 — translations**: the sk locale — UI strings, buyer-visible refusal
  wordings, catalog text (per docs/agents/catalog-translations.md),
  order-email templates.
- **S7 — rehearsal & go-live**: fresh backend + site builds, E2E on the
  preview (prod DB copy, so the dark channel rehearses for real), then
  prod: populate prices → flip the site to send the token → probe the shop
  API per channel.

A follow-on market (Italy) repeats S1/S4/S5 as config and account work,
copies the EUR price set, adds its rate-map and geo-map entries, and does
its own S6 translations.

## Open questions

- **S2 design** — the per-market amount shape in the canonical definition
  and the configurator's editing UX; blocks channel creation in prod
  (roadmap gate).
- **Geographic scope** — only SK visitors on the SK channel, everyone else
  (including other EU countries) on HU? Depends partly on the fallback-EU
  appetite.
- **Guard** — the env-gated dark-channel guard: wanted, or is
  "no price rows + unexposed token" enough while dark?
- **SK deposit value** — the HU rule is 6 000 Ft; the SK EUR rule is the
  owner's to set (ADR 0021 §9).
- **When the VAT switch is due** — the €10,000 threshold and whether the
  exemption reaches the SK sales; SK consumer-documentation requirements
  (language, proof of purchase). The owner's accountant answers; the code
  does not depend on it.
