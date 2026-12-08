# ADR 0022 — Storefront per channel: the multi-market rollout architecture

Status: proposed (2026-11-29; revised 2026-12-03 after the pricing and
money audits and the owner's storefront requirements; revised 2026-12-05 —
payment method availability is an owner decision made in Vendure
(decision 10), and storefront assignment became an explicit owner act for
configurator products too (decision 9); revised 2026-12-07 — promotions,
shipping methods and payment methods stay in their storefront channel
(decision 13), and an order is priced only in its own channel (decision 14))

[ADR 0025](0025-hu-storefront-channel.md) (proposed) moves the HU storefront
to its own channel, superseding decision 1's "the HU storefront is the
default channel" and decision 13's creation handler, and amending decision
9, once accepted. Decision 6 stands: products and variants are created only
in the default channel, now refused in every other channel.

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
   - **brand and domain:** `bellacot.eu` with its own logo, picked **by
     domain** (the owner's plan); both domains serve the same site. Owned
     and attached 2026-12-04 (zone in the same Cloudflare account, the
     Worker's custom domain, the prod CORS origins). The brand-by-domain
     switch shipped 2026-12-06 (decision 12); the domain served the
     Hungarian brand until then. **No www anywhere**: no www record or
     redirect on the new zone; www origins are likewise not in the CORS
     allowlist (the `www.babasarok.net` Caddy redirect predates this and
     only catches stray wildcard-DNS visitors);
   - **deferred:** site content (product names and slugs, pages, contact
     details) — a known leak, its own later work;
   - **staying for now:** third-party touchpoints — Barion's merchant name,
     the Számlázz.hu seller, the GLS sender, the email sender;
   - **legal floor:** the Hungarian company stays disclosed as the trader
     (Consumer Rights Directive Art. 6(1)(b)–(c): the trader's identity and
     geographical address).
6. **Language stays independent of the storefront**: it follows the
   browser locale as today (ADR 0015). _Revised 2026-12-07 (owner
   direction): Slovak is a site language (`/sk/`), so Slovak-preferring
   visitors land on Slovak; the order's documents, emails and the Barion
   gateway follow the order's language._

Constraints carried from ADR 0021 §9: currency always comes from order or
price data (never hardcoded HUF); EUR has two decimals; the market
channel shares the default channel's products.

**Assumptions, not requirements** — the design keeps these open rather than
building on them: what a third country needs (its own prices or the EUR
ones); whether countries sharing a currency ever need different prices;
which promotions the EUR storefront offers; whether
stock stays shared (decision 6 records today's behavior). Payment methods
left this list on 2026-12-05: which methods a storefront offers is the
channel's payment method assignment — decision 10, not an open question.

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
   with delivery. **One channel per currency:** a country that shares the
   EUR prices joins the EUR channel (its delivery countries, zone, delivery
   seed), even when its VAT rate differs — the rate differences are
   handled per order, not per storefront. Storefronts are provisioned as
   generic data — code, currency, delivery countries, zone, delivery seed
   — never SK-hardcoded. Only a country that needs **its own prices,
   promotions or currency** becomes its own storefront: a new channel plus
   a price copy; nothing in the EUR storefront changes. Because countries
   with different rates share the channel, the EUR channel authors prices
   **net** (`pricesIncludeTax: false`): one authored base price per
   product, and each country's gross is derived as net × (1 + its rate).
   (While the channel is on the AAM exemption the distinction is a no-op —
   gross = net — which is why the flag is settled now, before any standard
   rate could make the flip change buyer prices. When a standard rate
   arrives, the standard-rate invoice path must derive from the stored net
   and the order's tax lines instead of re-extracting from gross.)
   The HU storefront keeps `pricesIncludeTax: true` (the owner authors the
   gross forint price; single rate, single country).
2. **Storefront prices live where each product kind prices from; no price
   sync.**
   - **Configurable products:** per-storefront amounts inside the canonical
     definition — ADR 0023.
   - **Ready-made products:** Vendure's native per-channel
     `ProductVariantPrice` rows, entered when the product is added to a
     storefront — ADR 0023.
   - **Shipping fees, deposits, set promotions, the free-shipping
     threshold:** one number per Vendure object, scoped by channel
     (decision 13 keeps each object out of the other storefront).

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
   country is **one hardcoded country → rate map**, the single source: each
   channel's default zone seeds (and force-repairs) its Standard TaxRate to
   the channel's **effective rate** — 0 under AAM, the country's standard
   under `standard` — the VAT-mode rate plugin moves the row when a
   channel's `vatMode` changes (PR against main, 2026-12-05), and product
   lines, the shipping calculator and the invoice fallback derive the rate
   through Vendure's tax machinery for the channel's default tax zone or
   the zone's country map (S1b, PR #145). On a net-authoring channel
   (pricesIncludeTax false) this is what keeps the shop API's `priceWithTax`
   equal to the order's charge under AAM — the listing and the basket can
   never disagree. The per-country VAT tools of option D are written
   when the EUR storefront leaves the exemption. B2C-only means no reverse
   charge, no VAT-number validation, no B2B checkout fields.
4. **Storefront selection: the visitor's country, decided by a per-request
   site endpoint.** Hungary → HU storefront; every other country → EUR
   storefront. The shop API (`api.babasarok.net`) is not behind Cloudflare
   (verified 2026-12-03: Caddy response, DNS straight to the VPS), so the
   backend never sees geo — the **site's Worker** decides. Prerendered
   pages are served as static assets without running the Worker
   (`run_worker_first` defaults to false; the repo's `wrangler.jsonc` sets
   no override), so selection is a no-store on-demand endpoint
   (`/storefront.json`, `prerender = false`) reading
   `Astro.request.cf?.country` (the Astro 7 / `@astrojs/cloudflare` 14 API;
   the old `locals.runtime.cf` throws). An allow-listed override cookie
   wins over geo (the manual switch, kept because it is nearly free); an
   unknown country shows **no prices** until the visitor chooses — never a
   silent HUF fallback. The catalog store and the basket await this one
   memoized selection before their first shop-API request and send its
   `vendure-token` from the two request builders
   (`src/lib/vendure/transport.ts`, `src/lib/basket/api.ts`); catalog
   resources are keyed by storefront + locale. **Each storefront keeps its
   own basket session** (its own bearer token): Vendure's active order
   belongs to one channel (`default-active-order-strategy.js:28-52`), and
   adding an item in the other channel would repoint the session's active
   order. Brand and logo follow the **domain**, independently of the
   storefront.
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
9. **Storefront assignment has one path: the product page's storefront card.**
   The stock channels card on the product page (a generic "assign to channel"
   dialog with a **price conversion factor** that copies the current
   channel's price × factor into the target channel's price row — no real
   currency conversion) is replaced by the storefront card (2026-12-05):
   ready-made products get the "Add to storefront" dialog with required
   per-variant EUR prices; configurator products show a note that the sync
   manages their membership. The stock bulk action on the product list and
   the variant page's channels card still offer the factor — carry-over goes
   through the card or the definition editor, never generic assignment.
   _Revised 2026-12-05 (M17, owner direction): configurator products get the
   same explicit assignment. The sync no longer assigns on EUR-price
   completeness and never removes; assignment and removal are the owner's
   card actions. The capability stays code: the card's assign action is
   disabled until every EUR amount of the definition exists, the storefront
   mutation re-checks it server-side, and a definition update that would
   leave an assigned product's EUR pricing incomplete is refused, naming the
   missing amounts. The sync's remaining EUR duty is the price write: while
   assigned, each definition save updates the variant's EUR price row._
   _Revised 2026-12-07 (ADR 0025): HU is no longer automatic either — both
   product kinds join every storefront, HU included, only through the card,
   which also removes._
10. **Payment method availability is an owner decision, made in Vendure**
    (the owner's direction, 2026-12-05). Which payment methods a storefront
    offers is the channel's assigned `PaymentMethod`s: M8's seed records
    the owner's initial choice (Barion as the EUR channel's only method)
    and the dashboard changes it at any time. The code follows the
    assignment instead of deciding: the payment step builds its menu from
    the shop API's `eligiblePaymentMethods` (the sibling of the shipping
    step's live `eligibleShippingMethods` query, `src/lib/basket/api.ts`),
    and the server's guards — the checkout refusal and the pending-order
    switch-to-transfer — test the order's channel's assigned methods, never
    trusting the site. The bank-transfer
    `PaymentMethodEligibilityChecker`, a rubber stamp today, becomes the
    capability gate: bank transfer settles HUF orders until the Számlázz.hu
    pipeline reads cents (After the MVP), so the checker refuses it on any
    other currency no matter the assignment. This replaces the three-branch
    currency rule — `bankTransferAvailable` in
    `backend/src/shared/storefront.ts`, re-exported by the site
    (`src/lib/basket/barion.ts`) and used by the payment step, the checkout
    refusal and the switch-to-transfer guard: the MVP outcome (the EUR
    storefront shows Barion only) becomes an assignment fact, not a code
    rule.
11. **The order emails' sender follows the order's domain, not its
    channel** (the owner's direction, 2026-12-05). The site serves both
    domains (decision 5's brand rule), the storefront follows the visitor,
    and the buyer's language is a third independent dimension — so the
    channel (and anything derived from it) is the wrong seam for the
    From address. The browser's `Origin` header rides every shop-API call
    for free; the placement transition records it (www-stripped hostname)
    as the order's `originDomain`, and the email settings become global:
    the dashboard's global settings hold one sender entry per domain (a
    list of full From headers; the entry whose address's domain matches
    the order's origin wins, entries outside the deployment's
    `API_ALLOWED_ORIGINS` hostnames never match) plus the one global owner
    inbox that replaced the per-channel notification address. The env
    senders stay the fallback while the dashboard fields are unset. The
    per-channel email fields are dropped (the migration copies any value
    already entered into the global list). Bellacot's sender needs its
    Cloudflare Email Routing verification before the first bellacot.eu
    order mails.

12. **Brand follows the domain, in one deployment** (2026-12-06, the
    2026-12-05 deferral picked up). One build still serves both domains; the
    brand switches at runtime, not at build time. The single source is
    `backend/src/shared/brand.ts` (the site imports it as `@babasarok/brand`
    and adds the asset imports in `src/lib/brand.ts`): per-brand name,
    domain, site URL, theme color and copyright (the brand identity left the
    Tina global config, so the Tina schema needs its Cloud push on the next
    deploy). On the site, on-demand endpoints (the web manifest, RSS, five
    favicon redirect endpoints) read the request's `Host` header; every page
    renders the server-known brand with the other brand's values in
    `data-brand-alt` attributes, which an inline pre-paint script in
    `Base.astro` applies when the hostname differs (and re-applies after
    ClientRouter swaps). The hero's top title, the checkout problem-report
    mailto and the logo alt texts follow the brand the same way. In the
    backend, an order's `originDomain` picks the brand beyond decision 11's
    From header: the email templates' name, site URL and link texts
    (`{{ brand.name }}`/`{{ brand.url }}`/`{{ brand.domain }}` in
    `email-templates/`), the Barion gateway's deposit item name and the
    Számlázz.hu deposit/refund line names. Known leaks, accepted: crawler-visible tags (title,
    `og:site_name`) and the canonical/sitemap URLs of prerendered pages stay
    Babasarok-branded on bellacot.eu (cross-domain canonical policy is its
    own later work); no-JS visitors on bellacot.eu see the Babasarok brand;
    the legal pages keep disclosing the Hungarian company on both domains
    (requirement 5's legal floor).

13. **Promotions, shipping methods and payment methods stay in the storefront
    channel they belong to** (2026-12-07). Vendure assigns every entity created
    in a channel to the default channel as well
    (`ChannelService.assignToCurrentChannel`), and the default channel is the
    HU storefront — so an EUR promotion would apply to HU orders with its cent
    amounts read as forints, and an EUR set promotion sharing members with a HU
    one would switch off every HU set discount (overlapping set promotions
    apply none). Vendure refuses removing a promotion from the default channel
    through the admin API (`removePromotionsFromChannel`), so the owner cannot
    undo it. A blocking event handler (`plugins/storefront`) removes the default
    channel inside the creating transaction whenever a promotion, shipping
    method or payment method is created in another channel. The stock
    `assignPromotionsToChannel` and `assignShippingMethodsToChannel` mutations
    are refused when the target channel's currency differs from the active
    channel's — their amounts are bare numbers; each storefront gets its own
    promotion or method in its own currency. Payment-method assignment stays
    open (decision 10: it is the owner's availability decision, and a payment
    method carries no amount). Facets and collections carry no amounts and
    follow Vendure's default.

14. **An order is priced only in its own storefront channel** (2026-12-07).
    Vendure reprices draft-order mutations and order modifications with the
    admin request's active channel — its promotions, prices and tax
    (`getActivePromotionsInChannel(ctx)`, `order-modifier.js:539-556`) — and
    every order is also in the default channel, so the dashboard's HU view
    opens EUR orders too. The admin API refuses `modifyOrder` and the
    draft-order mutations unless the active channel is the order's storefront
    channel (its non-default channel, else the default), naming the channel
    to switch to (`plugins/storefront`). Other order actions — states,
    payments, refunds, fulfillments, notes — price nothing and stay open from
    any channel.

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
  (default `vendure-token`); an absent token resolves to the default
  channel, an unknown one throws `ChannelNotFoundError`
  (`channel.service.js:198-213`).
- Prices are not synchronized across channels by default
  (`ProductVariantPriceUpdateStrategy`).
- Every service that creates a channel-aware entity assigns it to the
  active channel and the default channel (`ChannelService.assignToCurrentChannel`,
  `channel.service.js:94-99`); `removePromotionsFromChannel` refuses the
  default channel (`promotion.service.js:176-179`). Order calculation and
  admin order modification read the promotions of the request's channel
  (`getActivePromotionsInChannel`, `promotion.service.js:226-238`).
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

## De-risking results (2026-12-03)

Every external unknown of the MVP was grounded in primary docs or a
test-environment probe; each item names its source and what is left.

- **GLS to Slovakia.** The MyGLS API takes `DeliveryAddress.CountryIsoCode`
  as an ISO 3166-1 code with no destination allowlist
  ([MyGLS API guide](https://api.mygls.hu/docs/MyGLS_API.pdf)). Probe on
  `api.test.mygls.hu` with the Hungarian test account: one prepaid parcel
  to Bratislava (`SK`, `81101`), no `ServiceList`, no COD — created without
  errors (`ParcelId 16699614`), then deleted (`SuccessfullyDeletedList`).
  Our builder already takes the country from the order address
  (`gls-label-request.ts`, `mygls-client.ts:wireAddress`) and stays on the
  HU API host; no code change. **Left:** whether the owner's live contract
  includes export to Slovakia, and at what rate (GLS Hungary offers EU
  export products to business accounts —
  [export products](https://gls-group.com/HU/hu/rendszeres-csomagfeladas/szallitas-menete/csomag/),
  [business terms 2026-11-01](https://gls-group.com/HU/media/downloads/GLS_Altalanos_Uzleti_Feltetelek_20261101.pdf)).
- **Számlázz.hu EUR invoices.** `<penznem>EUR</penznem>`; the automatic MNB
  rate is `<arfolyamBank>MNB</arfolyamBank>` with `<arfolyam>` **omitted**
  (XSD comment; the XML sample's `0.0` is inconsistent with it); fixed
  `<fejlec>` order `fizmod, penznem, szamlaNyelve, megjegyzes?,
arfolyamBank?, arfolyam?, rendelesSzam…`
  ([xmlszamla.xsd](https://www.szamlazz.hu/szamla/docs/xsds/agent/xmlszamla.xsd),
  [currencies](https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/currencies)).
  Line amounts are `double` and fractional amounts are allowed for foreign
  currency, but the Agent validates each line's arithmetic (errors
  259–264) — EUR lines must be exact in cents, not built with our
  whole-forint rounding (`invoice-xml.ts` `netOf`, `aamLinesXml`).
  `szamlaNyelve` `en` is allowed; consumers need no tax number. Storno
  references the document by number (no amounts); a correction is a
  regular invoice and must carry the EUR currency and decimal amount.
  The document-query response is decimal with `devizanem`; our parser
  requires integers (`szamlazz-http-agent.ts` `AgentDocumentStateSchema`).
  **Left:** one test-account run (omitted vs `0.0` rate, an EUR correction).
- **Barion EUR.** `Total` allows two decimals for EUR; items are not
  validated against the total; `AmountToRefund` is a decimal; the EUR card
  minimum is €0.10; the shop's wallet needs an EUR account, no separate
  POSKey is documented ([Payment-Start-v2](https://web.archive.org/web/20260122015633/https://docs.barion.com/Payment-Start-v2),
  [Payment-Refund-v2](https://web.archive.org/web/20241204150844/https://docs.barion.com/Payment-Refund-v2),
  [Supported currencies](https://docs.barion.com/Supported_currencies)).
  In our code, Start converts through `toBarionAmount()` but with the
  process-global precision (`barion.service.ts` `moneyPrecision()`), and
  **refunds send the raw minor-unit amount** (`barion.handler.ts`
  `createRefund` → `api-client.ts` `refundPayment`). **Left:** a sandbox
  run once the EUR wallet account exists.
- **Storefront selection.** Verified above (decision 4): the API is not
  proxied; the site Worker reads `Astro.request.cf?.country` in an
  on-demand route; static assets bypass the Worker by default
  ([static assets routing](https://developers.cloudflare.com/workers/static-assets/binding/),
  [Astro Cloudflare guide](https://docs.astro.build/en/guides/integrations-guide/cloudflare/#the-cf-object)).
  **Left:** the zones' IP Geolocation setting and a deployed probe of
  `request.cf.country` on both domains; whether the shop API's CORS
  preflight accepts the `vendure-token` header (`vendure-config.ts` CORS
  sets origin/credentials only).
- **The bank-transfer paths stay out of EUR.** The Számlázz.hu sweep only
  walks orders still in `ArrangingPayment` with issued documents
  (`szamlazz-sweep.service.ts`), so Barion-paid EUR orders never reach the
  integer-only IPN parsing — provided the EUR storefront offers no bank
  transfer through its channel assignment (decision 10), including the
  pending-order "switch to bank transfer" path.
- **Dashboard money patch.** Prototyped (branch
  `spike/dashboard-currency-money`): every stock-dashboard money consumer
  was inventoried — all 18 call sites of `useLocalFormat` and `MoneyInput`
  already have a currency (the order's, or the active channel's) — and the
  patch makes `useLocalFormat`, `MoneyInput`, the refund conversions,
  operation-argument summaries and metrics use that currency's digits;
  `FormatBridge` moves inside `ChannelProvider` to read the active currency,
  and `@vendure-io/ui`'s `Money` pins HUF to 0. The patch applies cleanly,
  `check:dashboard` shows no new errors, the global precision stays 0. The
  patched source cannot import our shared helper reliably (no workspace
  package; a relative path into `node_modules` is layout-bound), so the
  rule is inlined in the patch and **a repo test compares the two** so they
  cannot drift. **Left:** the owner's click-through (HUF and EUR variant
  price, a promotion amount argument, an order's totals, in both channels).

## MVP

Scope decided by the owner on 2026-12-03: EUR prices in cents (two
decimals), set discounts and the free-shipping threshold in EUR, ready-made
products included (through the "Add to storefront" dialog and the guard),
**Barion prepay only** — the EUR channel's payment method assignment,
decision 10, not a code rule — home delivery to Slovakia, no cash on
delivery, no bank transfer. Out of the MVP: VAT per country, the
side-by-side price editor, the site content leaks, third-party branding.

Slices; each lands on its own. Status as of 2026-12-03.

| #   | Slice                                                                                                                                                                                                                                                                                                                                                                            | Depends on   | Status           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------- |
| M1  | **Rate map** (S1b): `{ HU: 27 }` as the single standard-rate source                                                                                                                                                                                                                                                                                                              | —            | merged (PR #145) |
| M2  | **Storefront channel guard**: refuses the stock assign-to-channel mutations and product/variant creation outside the default channel                                                                                                                                                                                                                                             | —            | merged (PR #146) |
| M3  | **Projection** (S2.1): `definitionForStorefront` at both read points; non-default channels are not priced                                                                                                                                                                                                                                                                        | —            | merged (PR #147) |
| M4  | **Currency helper and our surfaces** (S0a): one currency-digits rule; order/transfer/alert emails, audit log, order-lifecycle and definition dashboard extensions, the set-promotion action label and guard formatting use the row's or order's currency                                                                                                                         | —            | merged (PR #148) |
| M5  | **Stock dashboard patch** (S0b): price display and entry per currency                                                                                                                                                                                                                                                                                                            | M4           | PR #152          |
| M6  | **Barion EUR**: per-currency conversion at Start; convert refunds before allocation                                                                                                                                                                                                                                                                                              | M4           | PR #150          |
| M7  | **Számlázz.hu EUR**: `penznem`/`arfolyamBank` from the order, exact-cent line arithmetic, EUR corrections, decimal document-query parsing with `devizanem`                                                                                                                                                                                                                       | M4           | PR #151          |
| M8  | **EUR storefront provisioning (dark)** (S1): storefront record, SK zone and country, channel (EUR, `aam`), SK rate-map entry, Barion as its only payment method, SK home-delivery method (EUR fee, deposit 0) behind a "destination country is in [SK]" eligibility checker                                                                                                      | M1           | PR #153          |
| M9  | **Per-storefront stored prices** (S2.2): stored schema, migration, completeness, per-storefront 0 rule, the sync's EUR channel membership and variant row                                                                                                                                                                                                                        | M3, M8       | merged (PR #156) |
| M10 | **Editor toggle** (S2.3, MVP form): a HU/EUR switch edits the selected storefront's amounts; "EUR prices missing" warnings                                                                                                                                                                                                                                                       | M5, M9       | PR #158          |
| M11 | **"Add to storefront" dialog** (S2.4): required per-variant EUR prices, one server call assigning and pricing in a transaction                                                                                                                                                                                                                                                   | M2, M5, M8   | PR #159          |
| M12 | **Site storefront selection**: `/storefront.json`, the memoized storefront client, `vendure-token` in both request builders, catalog keyed by storefront + locale, a basket session per storefront, the manual switch                                                                                                                                                            | M8           | PR #149          |
| M13 | **Site EUR checkout**: configurator prices in the storefront's currency (the `Ft` literals in the configurator components), Slovakia in the address form, Barion only on the payment step (the step hardcodes Barion and bank transfer — `PaymentStep.svelte`), no pending-order bank-transfer switch                                                                            | M12          | merged (PR #157) |
| M14 | **Seam tests**: backend integration — the same configuration in HU and EUR, an unpriced product refused in EUR, the guard; checkout E2E in both storefronts via the manual switch                                                                                                                                                                                                | M8–M13       | planned          |
| M15 | **Go-live**: Barion EUR wallet + sandbox run, Számlázz.hu test-account run, GLS contract, deployed geo probe on both domains, prices and promotions entered, preview rehearsal on a production copy, then enable selection                                                                                                                                                       | all          | owner + ops      |
| M16 | **Payment methods are Vendure data** (decision 10): the payment step's menu from the shop API's `eligiblePaymentMethods`; the checkout refusal and the switch-to-transfer guard test the order's channel's assigned methods; the bank-transfer checker becomes the capability gate; the shared `bankTransferAvailable` currency predicate is retired from all three call sites   | M13          | PR #163          |
| M17 | **Explicit configurator storefront assignment** (decision 9 revision): the storefront card assigns and unassigns configurator products, gated on full EUR pricing (client hint + server check); the sync only writes the EUR price while assigned; the definition update refuses while assigned-incomplete, naming the missing amounts; the editor marks every missing EUR input | M9, M10, M11 | merged           |
| M18 | **Storefront-scoped promotions and methods** (decision 13): promotions, shipping methods and payment methods created in a storefront channel leave the default channel; cross-currency promotion and shipping-method assignment refused                                                                                                                                          | M8           | merged (PR #181) |
| M19 | **Order pricing in its own channel** (decision 14): `modifyOrder` and the draft-order mutations refused outside the order's storefront channel                                                                                                                                                                                                                                   | M18          | PR #182          |

M4, M8 and M12's endpoint can start in parallel; M5–M7 follow M4.

**Deferred, recorded as known leaks** (requirement 5): Hungarian site
content shown to EUR visitors (product names and slugs, pages, contact
details), Barion's merchant name, the Számlázz.hu seller, the GLS sender,
the email sender.

## After the MVP

The side-by-side price editor; VAT per country (address-based zone and the
fixed-gross price strategy) once the EUR storefront leaves the exemption;
cash on delivery and bank transfer in EUR (an EUR bank account, decimal
IPN parsing); the content leaks; a country of its own when one needs it.

## Open questions

Owner:

1. **EUR delivery data** — the SK method's name and EUR fee; the EUR
   free-shipping threshold and set-discount amounts (data, not code — but
   the seed needs the method name).
2. **GLS contract** — does the live contract include export to Slovakia,
   and at what rate? (GLS sales; the API side is proven.)
   _Direction 2026-12-06: the shop can only ship from Hungary — Slovak
   labels go through the one Hungarian account on `api.mygls.hu`
   ([ADR 0020](0020-gls-labels-via-mygls-api.md)'s single-account
   amendment); the question narrows to the live contract's export
   terms and rates._
3. **Tax treatment of SK sales** — below the €10,000 threshold the
   Hungarian rules apply; is the domestic AAM exemption (and the `AAM`
   code on the invoice) the right treatment for these sales, or is NAV's
   cross-border SME exemption involved
   ([NAV](https://nav.gov.hu/ado/sme---kisvallalkozasok-kozossegi-alanyi-adomentessegi-rendszere/uj-lehetoseg-a-kisvallalkozasoknak-az-unios-alanyi-adomentesseg-azaz-az-sme-rendszer))?
   The accountant answers; it decides the invoice's VAT code, not the
   architecture.
4. **Basket on a manual switch** — keep a separate basket per storefront
   (recommended) or empty the basket on switch?
5. **Unknown country** — ~~show no prices until the visitor picks a
   storefront (recommended), or default unknowns to the EUR storefront?~~
   _Direction 2026-12-06: show no prices until the visitor picks. Only the
   supported delivery countries (today HU, SK) resolve a storefront from
   geography; every other country forces the region dialog, which offers
   the supported delivery countries. The pick selects the channel and
   preselects the checkout's delivery country, which becomes display-only._
6. **Invoice language for EUR orders** — English (`szamlaNyelve` `en`)?
7. **Barion funding sources** — card plus Google Pay, Apple Pay and Barion
   balance as today, for EUR too?

8. **Számlázz.hu VAT rounding (affects HUF today too)** — the
   standard-rate invoice lines let VAT absorb rounding (VAT = gross − net);
   the Agent checks VAT = net × rate (errors 260/263) and its docs state no
   tolerance ([error handling](https://docs.szamlazz.hu/hu/agent/basics/error-handling)).
   Only relevant once a channel leaves the exemption; one test-account
   invoice at 27% settles it.

Ops checks (no decision needed): ~~IP Geolocation on both Cloudflare
zones~~ (on; verified by the owner 2026-12-04 — belt-and-braces: the
Worker's `request.cf.country` comes from the runtime, and the preview
resolved geography without any zone toggle); ~~the shop API's CORS
preflight with the `vendure-token` header~~ (verified 2026-12-04 for
`bellacot.eu` too); the Barion wallet's EUR account.

## Manual verification checklist (unverified in the slice PRs; a human must do these)

Everything below needs a human; automated checks cover the rest. Each item names the PR that introduced it.

### Site EUR checkout (M13, #157) — on a preview with `EUR_STOREFRONT_TOKEN` set

- [ ] Europe (€) storefront: a configurator product's option surcharges, the breakdown rows and the total show the authored EUR prices formatted in euros (cents); a length-priced product's per-meter row too.
- [ ] Europe (€) storefront: the Szállítás step offers Slovakia in the Ország dropdown; choosing it brings up the SK home-delivery method, and the Fizetés step offers Barion only (no Átutalás) — also when returning to a pending Barion order's checkout.
- [ ] Europe (€) storefront: a Barion payment that fails lands on the confirmation page without a switch-to-bank-transfer button (the emailed link on another device too).
- [ ] Hungary (Ft): every amount unchanged — whole forints with " Ft"; both payment methods offered; the switch-to-transfer still offered on the confirmation page (same device and via the emailed link).

### Storefront selection on the site (#149) — on a preview with `EUR_STOREFRONT_TOKEN` set

- [ ] From an unknown/unavailable-geo request the Language and Region dialog opens by itself; prices stay absent until a storefront is chosen.
- [ ] Choose **Magyarország (Ft)**: the page reloads with HU prices; add a product to the basket.
- [ ] Open the dialog, choose **Europe (€)**: the EUR basket is separate from the HU one; switch back to Hungary — the HU basket is restored.
- [ ] The choice survives a page reload and a new tab (override cookie, 1 year).

### Dashboard money (#152)

- [ ] In the HU channel: a variant price displays and enters as whole forints; save and reopen.
- [ ] In the EUR channel: a variant price stored as 1999 displays as 19.99; entering 19.99 stores 1999; save and reopen.
- [ ] A promotion's amount argument displays/enters per the channel currency; save and reopen.
- [ ] HUF and EUR orders: totals, and the order-lifecycle block's deposit and refundable balance, format with the order's currency.
- [ ] Product definition editor prices behave per the current display rule while the EUR channel is active (HU amounts stay whole forints).

### EUR storefront provisioning (#153)

- [ ] Set `EUR_CHANNEL_TOKEN` (backend) and boot: the EUR channel, SK country/zone/rate, Barion-only payment, and the SK home-delivery method exist; HU is unchanged.
- [ ] Without the token set, boot logs that the EUR storefront stays unprovisioned and nothing changes.

### Storefront-scoped promotions and methods (#181) — dashboard, EUR channel provisioned

- [ ] With the EUR channel active, create a promotion: it shows in the EUR channel's promotion list and not in the HU (default) channel's.
- [ ] Same for a shipping method and a payment method.
- [ ] With the HU channel active, select a promotion and run "Hozzárendelés csatornához" → EUR: the Hungarian refusal names the HUF/EUR mismatch; the same for a shipping method.
- [ ] Assigning a payment method (e.g. Átutalás) to the EUR channel still works.

### Order pricing in its own channel (#182) — dashboard, EUR channel provisioned

- [ ] With the HU channel active, open an EUR order's Modify page: the Hungarian refusal names the „eur” channel; switch to the EUR channel and the modification works.
- [ ] A draft order created in the EUR channel cannot be edited from the HU channel, and the reverse.
- [ ] HU orders modify from the HU channel as before.

### Per-storefront stored prices (#156)

- [ ] After the migration runs, edit a configurable product's HU prices in the dashboard and save: HU behavior unchanged, authored EUR prices preserved.
- [ ] A fully EUR-priced definition becomes available in the EUR storefront at its authored EUR price; an incompletely priced one is not offered there.

### Barion (#150) — sandbox, needs the wallet's EUR account

- [ ] A EUR payment starts and completes at two decimals (e.g. €19.99; check the €0.10 minimum boundary and >2-decimal rejection if cheap to test).
- [ ] A partial EUR refund refunds exactly the chosen amount; a **second** partial refund also succeeds (remaining-based allocation); the running total never exceeds what was paid.
- [ ] A refund larger than the remaining amount is refused with the Hungarian owner-facing message.
- [ ] HU (HUF) start/refund behavior unchanged.

### Számlázz.hu (#151) — test account

- [ ] An EUR AAM invoice with `arfolyamBank=MNB` and omitted `arfolyam` is accepted (and compared against `arfolyam=0.0`, settling the docs discrepancy).
- [ ] The Agent accepts the cent-exact EUR lines (errors 259–264 stay silent).
- [ ] An EUR correction (helyesbítő) issues correctly against an EUR invoice.
- [x] The document query returns `devizanem` and decimal amounts that parse into minor units (2026-12-05, live test account against `BAB-2026-19`: `devizanem` `EUR`, totals come back as plain `15`, `documentStateOf` parses them to 1500 minor units and one `Bankkártya` 1500 payment; the method string arrives HTML-entity-escaped (`Bankk&#225;rtya`) — parsed as-is, harmless today, unescape if it is ever shown).
- [x] A HUF document's query answers `devizanem` `Ft`, not `HUF` (2026-12-07, live account against `D-BABW-47`); the parser reads it back as `HUF`.
- [ ] One standard-rate (27%) invoice settles the VAT-tolerance question (open question 8 — affects HUF today too).

### Environment / ops (spans the PRs)

- [x] IP Geolocation on both Cloudflare zones (owner, 2026-12-04).
- [ ] bellacot.eu's sender verified in Cloudflare Email Routing before the
      first bellacot.eu order mails (the email From is picked per the
      order's origin domain; an unverified domain's sender fails to send).
- [ ] A deployed probe of `request.cf.country` on both domains (go-live:
      `curl https://bellacot.eu/storefront.json` from the SK-egress VPS
      returns `{"storefront":"eur",…}` once the prod tokens are in — only
      after DNS fully serves the zone through Cloudflare, verified by a
      `cf-ray` response header; a stale record or resolver cache can
      otherwise answer from the pre-cutover host).
- [x] The shop API's CORS preflight accepts the `vendure-token` header
      (2026-12-04; the new domain's origins added to prod's
      `API_ALLOWED_ORIGINS` at the same time).
- [ ] GLS live contract includes export to Slovakia, at the owner's rate.
- [ ] The SK tax treatment (AAM vs NAV cross-border SME) confirmed with the accountant before go-live.
- [x] Ordering: the backend's `EUR_CHANNEL_TOKEN` is set and the channel
      provisioned **before** the site's `EUR_STOREFRONT_TOKEN`. Structural
      since 2026-12-05: one build variable (`EUR_STOREFRONT_TOKEN`) is the
      channel token for both sides — the ship script binds it to the Worker
      and writes it into the stack's `.env` before the containers boot, in
      the same deploy, backend first. Go-live is setting the Production
      variable (a fresh token; the preview value is burned). A stack without
      the variable stays dark (fail-closed). **Superseded 2026-12-08, after
      go-live:** the token is public (`/storefront.json` hands it to every
      browser), so the live value is hardcoded in `STOREFRONTS.eur.channel`
      next to the HU one and both build/runtime variables are gone; every
      stack provisions and selects the EUR storefront.
- [ ] Barion wallet has an EUR account; Számlázz.hu account settings allow EUR/MNB invoicing.
