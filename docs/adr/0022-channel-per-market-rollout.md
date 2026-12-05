# ADR 0022 — Storefront per channel: the multi-market rollout architecture

Status: proposed (2026-11-29; revised 2026-12-03 after the pricing and
money audits and the owner's storefront requirements)

Part of epic 9 (expand to Slovakia). The owner's earlier decisions are
recorded in [ADR 0021 §9](0021-barion-payment-integration.md) (2026-11-22)
and the
[roadmap's epic 9 notes](../roadmap.md#epic-9-design-notes-multi-market-tax--pricing).
Per-market prices in the canonical definition and the market assignment of
products are [ADR 0023](0023-per-market-definition-prices.md).

Evidence base, gathered 2026-11-27 to 2026-12-03: the installed Vendure
3.8.1 source (cited file:line), the repo's pricing, sync, VAT, invoicing
and money code (audited 2026-12-03), the Vendure Channels and Taxes guides
(docs.vendure.io), Saleor's channel docs (docs.saleor.io), Shopify Markets
docs (help.shopify.com), Slovak VAT rates (slovensko.sk), the EU OSS pages
(vat-one-stop-shop.ec.europa.eu, NAV booklets) and the Consumer Rights
Directive (EUR-Lex).

## Requirements

Stated by the owner (2026-12-03):

1. **No B2B** anywhere.
2. **Slovakia first, with EUR prices set independently of HUF.**
3. **Delivery options per country** (likely).
4. **Visitors get the right prices for where they visit from**: the
   storefront follows the visitor's location, carried in the request
   headers. Hungary gets the HU storefront; **every other country gets the
   EUR storefront**. A visitor may switch storefront by hand where that is
   the simpler build.
5. **Nothing points Slovak visitors to a Hungarian site or company**, scoped
   for now to:
   - **brand and domain:** `babacot.eu` with its own logo, picked **by
     domain** (the owner's plan); both domains serve the same site;
   - **deferred:** site content (product names and slugs, pages, contact
     details) — a known leak, its own later work;
   - **staying for now:** third-party touchpoints — Barion's merchant name,
     the Számlázz.hu seller, the GLS sender, the email sender;
   - **legal floor:** the Hungarian company stays disclosed as the trader
     (Consumer Rights Directive Art. 6(1)(b)–(c): the trader's identity and
     geographical address).
6. **Language stays independent of the storefront**: it follows the
   browser locale as today (ADR 0015). There is no Slovak locale; Slovak
   visitors are expected to land on English.

Constraints carried from ADR 0021 §9: currency always comes from order or
price data (never hardcoded HUF); EUR has two decimals; the market
channel shares the default channel's products.

**Assumptions, not requirements** — the design keeps these open rather than
building on them: what a third country needs (its own prices or the EUR
ones); whether countries sharing a currency ever need different prices;
which payment methods and promotions the EUR storefront offers; whether
stock stays shared (decision 6 records today's behavior).

## Context

Today the shop is one channel: the Vendure default channel with HUF,
`pricesIncludeTax`, the HU zone as both default zones, and HU delivery
methods. The site sends no `vendure-token` (`src/lib/vendure/transport.ts`,
`src/lib/basket/api.ts`), so every request lands in the default channel.
The site is a static build (`astro.config.ts`: `output: "static"`); only
the detail routes, the search index and the sitemap render per request.
Catalog prices load in the browser through the catalog store (ADR 0017),
and no prerendered HTML carries a price (`src/lib/catalog/crawlerMeta.ts`).
No site code reads the visitor's location today.

Epic 7's Barion work has landed (ADR 0021): the deposit is a
shipping-method custom field (single source, 0 = full prepay), and the
payment handler takes the currency from the order. The seller is VAT
exempt (alanyi adómentes): `vatMode` is a channel custom field defaulting to
`aam`; the owner switches a channel to `standard` in its settings, and each
order records the mode it was placed under.

Configurable products price entirely from their canonical definition, one
HUF value set in a JSONB column with no market dimension (ADR 0023).

## Priorities (ranked)

1. **Buyer pays the authored gross price.** A price that drifts with a
   VAT-rate difference is a pricing distortion, not a rounding note.
2. **Inside a storefront, every amount is in its currency by
   construction.** Product prices are keyed by currency in Vendure, but
   promotion amounts, shipping fees and our deposit are single numbers:
   Vendure's `minimum_order_amount` compares the order total to a raw
   number (`min-order-amount-condition.js:19`), so a 60 000 HUF threshold
   would read as 600 € in a shared channel.
3. **Per-country scope where buyers see it**: delivery methods and the VAT
   a country's law requires.
4. **No bespoke branching inside core pricing or payment logic.**
5. **Smallest change wins; the third country stays cheap either way.**

## Options

### A. Do nothing / not now

Rejected: epic 9 is the owner's goal.

### B. One channel, HUF and EUR as its currencies

Vendure lets a channel carry several currencies with a price row per
currency. Rejected by priority 2: every promotion, shipping method and the
deposit would need currency branching.

### C. One channel per country

Rejected: countries that share prices would each carry a full copy of
every price, kept equal by hand — and requirement 4 sends every non-HU
country to one EUR storefront.

### D. One channel per storefront (chosen)

A **storefront** is a channel: one currency, one price list, its
promotions, its delivery methods. It serves the countries mapped to it.
The catalog is shared: every variant stays assigned to the default channel
and is assigned to storefront channels, which carry their own
`ProductVariantPrice` rows for ready-made products; configurable products
carry per-storefront amounts in their definition (ADR 0023). This is
Vendure's documented "multiple shops sharing inventory" pattern (Channels
guide) and the mainstream model: Saleor channels have exactly one currency
and its docs' own example is an `EU` channel covering eight countries
(docs.saleor.io, Channels); a Shopify market is a group of regions priced
in one currency (help.shopify.com, Markets).

What differs between countries _inside_ a storefront uses Vendure's
extension points, each written when first needed:

- **Delivery per country:** a shipping eligibility checker "destination
  country is in [...]" (`ShippingEligibilityChecker`) gives each country
  its own methods — names, fees and deposits, the deposit staying the
  method's single source (ADR 0021). Countries without a method cannot
  check out: the EUR storefront shows prices to every non-HU visitor, but
  only countries with delivery can order.
- **VAT per country** once the storefront leaves the exemption:
  `AddressBasedTaxZoneStrategy` picks the destination's zone, and a custom
  `ProductVariantPriceCalculationStrategy`
  (`catalogOptions.productVariantPriceCalculationStrategy`,
  `vendure-config.d.ts:893`) keeps the authored gross fixed in every zone,
  extracting each country's own rate. The default strategy would re-derive
  the net at the channel default zone's rate and add the destination rate
  on top, so 100 € authored under 23% would charge an Italian buyer
  100/1.23×1.22 = 99.19 € — the fixed-gross strategy is what keeps
  priority 1.

## Decision

1. **Two storefronts: HU (HUF) and EUR.** The HU storefront is the default
   channel; the EUR storefront is a new channel, internally a neutral
   market (not named after a country), with Slovakia its first country
   with delivery. Storefronts are provisioned as generic data — code,
   currency, delivery countries, zone, delivery seed — never SK-hardcoded.
   If a country ever needs prices, promotions or a currency of its own, it
   becomes its own storefront: a new channel plus a price copy; nothing in
   the EUR storefront changes.
2. **Storefront prices live where each product kind prices from; no price
   sync.**
   - **Configurable products:** per-storefront amounts inside the canonical
     definition — ADR 0023.
   - **Ready-made products:** Vendure's native per-channel
     `ProductVariantPrice` rows, entered when the product is added to a
     storefront — ADR 0023.
   - **Shipping fees, deposits, set promotions, the free-shipping
     threshold:** one number per Vendure object, scoped by channel.

   `syncPricesAcrossChannels` stays off. The definition sync writes only
   the default channel's row and leaves storefront rows alone (verified:
   `jobContext()` builds a default-channel context;
   `ProductVariantService.update` writes `ctx.channelId` only). Selection
   stays Vendure's default (channel first, then currency).

3. **VAT stays a manual owner switch.** Every channel starts on the AAM
   exemption. Leaving it is the owner's act: switching a channel to
   `standard` in its settings, or moving the whole shop's Számlázz.hu
   account to another still-exempt company (an environment change). When
   the switch is due (the €10,000 EU-wide distance-selling threshold, the
   exemption's reach) is the owner's and the accountant's call, so no code
   anticipates it beyond making the switch work. The standard rate per
   country is **one hardcoded country → rate map**, the single source: the
   setup plugin seeds (and force-repairs) each channel's default zone
   Standard TaxRate to the channel's effective rate (0 under AAM, the
   country's standard under `standard`), the `VatModeRatePlugin` moves the
   row when a channel's `vatMode` changes, and product lines read the rate
   through Vendure's tax machinery for the channel's default tax zone while
   the shipping calculator and the invoice fallback derive the standard
   rate from the zone's country map (S1b, PR #145; the effective-rate row
   from the 2026-12 VAT-mode fix). The per-country VAT tools of option D
   are written when the EUR storefront leaves the exemption. B2C-only means
   no reverse charge, no VAT-number validation, no B2B checkout fields.
4. **Storefront selection: the visitor's country, from the request
   headers.** Hungary → HU storefront; every other country → EUR
   storefront. The decision is made per request at the edge (the static
   pages cannot see headers), handed to the browser, persisted in a
   cookie, and turned into the `vendure-token` by the catalog store and
   the basket. A manual storefront switch is offered where it is simpler
   than not (the cookie makes it nearly free). Brand and logo follow the
   **domain**, independently of the storefront.
5. **Dark storefront before go-live.** The `Channel` entity has no
   `enabled` flag (verified); a channel is dark because nothing references
   it: the site never selects it and no storefront prices exist
   (`getProductVariantPrices` filters strictly by the active channel, no
   fallback; no EUR amounts in the definitions).
6. **Products and variants are created only in the default channel.**
   Vendure always assigns a new Product/Variant to the default channel and
   writes a default-channel price row with the same numeric value
   (`ProductVariantService.create`; the Channels guide carries the same
   caution). A guard refuses creation in a storefront channel's context
   (ADR 0023).
7. **Stock is per-variant, shared across storefronts.** A unit is buyable
   from any storefront; allocation is shared — today's behavior, kept.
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
   no rescale) stands, reached at the boundaries.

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

Slices; each shippable on its own. S0a precedes any EUR amount; S3 starts
with its spike.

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
- **S1 — EUR storefront provisioning (dark)**: the storefront record, the
  SK zone and country, the channel (EUR, `pricesIncludeTax: true`,
  `vatMode` `aam`, token), the SK rate-map entry and TaxRate, the delivery
  seed (own names, fees, deposit values). No prices; nothing selects it.
- **S2 — per-storefront prices**: ADR 0023's slices.
- **S3 — storefront selection**, starting with a spike that answers:
  does the visitor's country header reach a per-request endpoint on our
  Cloudflare setup; can a static page learn its storefront before the
  catalog loads, so HUF never flashes before EUR; does the edge cache stay
  safe (no prerendered HTML may vary by storefront). Then the build: the
  edge decision and cookie, the manual switch if simpler, `vendure-token`
  plumbing through the transport, the basket API and the catalog store (a
  storefront switch resets the in-memory store), storefront-aware price
  formatting in the configurator. The domain-driven brand and logo are the
  owner's own plan and stay outside this slice; it only must not conflict
  with them (one static build serves both domains).
- **S4 — delivery for SK**: MyGLS SK account behind the GLS plugin's
  env-backed accounts (ADR 0020); the storefront's methods carry the
  deposit field from day one and are eligible for SK only (the
  per-country checker lands here, since the EUR storefront serves every
  non-HU visitor); parcel-shop picker slice if wanted at launch.
- **S5 — go-live operations**: Barion EUR wallet account (ADR 0021 §9); the
  EUR storefront's deposit value (owner decision); the S0c live runs.
- **S6 — rehearsal & go-live**: fresh backend + site builds, E2E on the
  preview (prod DB copy, so the dark storefront rehearses for real), then
  prod: populate prices → enable selection → probe the shop API per
  channel.

**Deferred, recorded as known leaks** (requirement 5): Hungarian site
content shown to EUR visitors (product names and slugs, pages, contact
details), Barion's merchant name, the Számlázz.hu seller, the GLS sender,
the email sender.

## Open questions

- **EUR storefront deposit value** — the HU rule is 6 000 Ft; the EUR rule is
  the owner's to set (ADR 0021 §9).
- **Payment methods and promotions on the EUR storefront** — Barion only,
  or bank transfer in EUR and cash on delivery too (an EUR bank account
  and EUR matching in Számlázz.hu)? Set discounts and a free-shipping
  threshold in EUR, or none at launch?
- **When the VAT switch is due** — the €10,000 threshold and whether the
  exemption reaches the SK sales. The owner's accountant answers; the code
  does not depend on it.
- **Dashboard patch import** — whether the patched dashboard source can
  import the shared currency helper from a workspace package (S0b
  verifies; fallback: the helper inlined into the patch, guarded by a test
  comparing both).
