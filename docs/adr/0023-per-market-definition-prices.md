# ADR 0023 — Per-market prices in the canonical definition, and market assignment

Status: proposed (2026-12-03)

Part of epic 9, slice S2 of
[ADR 0022](0022-channel-per-market-rollout.md) (one channel per market; the
first foreign market is the EU market in EUR). The owner decided the storage
shape, the incomplete-price behavior and the ready-made safeguard on
2026-12-03.

## Context

Verified in the repo and the installed Vendure source on 2026-12-03:

- **Configurable products price only from their definition.**
  `calculateUnitPrice` passes the variant's price through only for
  definition-less products (`backend/src/plugins/pricing/pricing-strategy.ts`);
  `valueVariantLine` (`backend/src/plugins/pricing/line-valuation.ts`) values
  every configured line — for the pricing strategy and the placement guard
  alike — from the stored definition. Every amount (base price, choice,
  toggle and input surcharges, the per-product material surcharges,
  embroidery flat or per word) is one integer in the definition JSONB
  (`backend/src/shared/product-definition/`, `MoneySchema = z.int().nonnegative()`).
- **The site prices configurable products in the browser** with the same
  shared pricing code (`@babasarok/pricing` →
  `backend/src/shared/pricing`, used by `src/lib/configurator/livePrice.ts`),
  from the definition the shop API's `Product.productDefinition` field
  returns (`ShopProductFieldResolver` in
  `backend/src/plugins/product/product.resolver.ts`). The listing's "from"
  price is the definition's base price
  (`src/lib/catalog/configuratorProduct.ts`).
- So definition amounts leave the server at exactly **two read points**:
  `valueVariantLine` and the shop `productDefinition` field. The other
  readers are the definition sync (the variant's display price), the 0 Ft
  save rule (`backend/src/plugins/product/product-definition.ts`), the
  audit log's formatting, and the dashboard editor
  (`backend/src/dashboard/product/product-definition-fields.tsx`,
  `product-definition-configurator.tsx`).
- **Assigning a variant to a channel copies its price.**
  `assignProductVariantsToChannel` writes `price × priceFactor` into the
  target channel in the target's default currency
  (`product-variant.service.js:701-714`): a 15 000 HUF ready-made variant
  added to the EU market would sell for 15 000 € (or 150.00 € with EUR in
  cents) until corrected. The stock dashboard reaches this through three
  UI paths — the product page, the product list's and the variant list's
  bulk actions — all calling `assignProductsToChannel` or
  `assignProductVariantsToChannel` (`product.api.graphql:55,61`).
- Definition shape changes have precedent as data migrations
  (`localized-definition-text`, `drop-product-definition-*`).

## Priorities (ranked)

1. **No product is sold in a market at a price the owner did not type for
   that market.** No HUF number ever reaches a EUR price.
2. **The HU market's behavior and output stay unchanged.**
3. **The shared pricing code, the site configurator and the basket stay
   untouched** — the market dimension is resolved before them.
4. **No stale or orphaned market prices are representable.**
5. **The owner's editing stays one place per price.**

## Options

### A. Do nothing / not now

EU-market configurable products cannot be priced at all. Rejected: S2
blocks the EU market.

### B. HU amounts in place, other markets as overlays

Each other market gets a separate price sheet keyed by field id and option
value. No migration — but renaming or removing a field or option leaves
orphaned or missing overlay entries (fails priority 4), and the HU market
becomes a special case.

### C. Every amount carries its per-market values (chosen)

Each amount becomes a per-market value set, e.g.
`price: { hu: 1500, eu: 650 }`. Deleting an option deletes its EU price
with it; nothing can point at a field or option that no longer exists. One
data migration wraps the existing amounts.

## Decision

1. **Storage: per-market amounts (option C).** Every amount in the stored
   definition is a `MarketMoney` — a value per market code, the HU market
   required, other markets optional. Market codes are the market records'
   codes (ADR 0022 decision 1), so the type is closed over the known
   markets. Amounts are in each market currency's minor units (ADR 0022
   decision 8): HUF whole forints, EUR cents. One data migration wraps
   every existing amount as `{ hu: <amount> }` and recomputes the
   revisions.
2. **Projection at the two read points.** A pure function
   `definitionForMarket(stored, market)` returns today's flat
   `ProductDefinition` with that market's amounts, or nothing when the
   market is not fully priced. `valueVariantLine` and the shop
   `productDefinition` field apply it with the request's market;
   `ProductDefinitionSchema` stays the projected (flat) shape, so the
   shared pricing code, the site and its schemas are unchanged, and the HU
   projection is byte-identical to today's output (unit-tested against the
   existing fixtures). The stored shape gets its own schema and type, so
   the compiler separates the two.
3. **Incomplete market prices: allowed and warned (owner decision).** A
   definition is priced for a market only when every amount carries that
   market. A partly priced market saves; the product is not sold in that
   market, and the dashboard shows "EU prices missing" on the definition
   list and the product page. The 0 Ft save rule runs per fully priced
   market.
4. **Editing.** Every price input shows one field per market, side by
   side, labelled with the market's currency; a "copy prices from another
   market" action fills a market from another (for a market split).
5. **Market membership follows the prices.**
   - **Configurable products:** the definition sync assigns the product to
     a market's channel when the definition is fully priced for it and
     removes it when it no longer is, and writes that channel's variant row
     from the market's base price (display data, as today). The stock
     assignment paths are never used for them.
   - **Ready-made products: the price is entered when the product is added
     to a market.** An "Add to <market>" dialog on the product page lists
     every variant with a required, empty price field in the market's
     currency; saving runs one server call that assigns the product and
     its variants and writes the typed prices in one transaction. A variant
     created later is not in the market (so not sold there) until added
     through the same dialog; the product page shows "1 variant not in
     <market>". Changing a market price later is the stock per-channel
     price editor.
6. **A guard makes the wrong paths impossible.** An admin-API interceptor
   (precedent: `set-promotion-guard.interceptor.ts`) refuses
   `assignProductsToChannel` and `assignProductVariantsToChannel` targeting
   a market channel, and `createProduct` / `createProductVariants` in a
   market channel's context (ADR 0022 decision 5). The refusal says what is
   wrong and points to "Add to <market>" on the product page. No confirmed
   flag on prices is needed: a market price exists only if the owner typed
   it.

## Rollout plan

Slices; each shippable on its own, S2.1 first.

- **S2.1 — projection**: `definitionForMarket` with unit tests, applied at
  both read points for the HU market only (stored data still flat). No
  visible change; the tests prove the HU output is identical.
- **S2.2 — storage**: the per-market stored schema and type, the migration
  (rehearsed on a production copy), the completeness rule, the per-market
  0 Ft rule, audit formatting per currency.
- **S2.3 — editor**: per-market inputs, the copy action, the "prices
  missing" warnings.
- **S2.4 — membership**: the sync's market assignment and variant rows;
  the "Add to <market>" dialog and its server call; the guard.
- **S2.5 — seam tests** (backend integration): the same configuration
  priced in the HU and EU channels; a partly priced product refused in the
  EU market; the stock assignment call refused by the guard; a ready-made
  product added through the dialog sells at the typed price.

S2.1–S2.3 need no market channel; S2.4–S2.5 need S1's dark channel and
S0a's currency helper.

## Risks

- **The editor is the largest change** (about 2 500 lines across the two
  configurator files); S2.3 is sized as its own slice, with the stored
  shape already landed so it can proceed field kind by field kind.
- **The migration touches every definition.** Recomputed revisions mark
  every product changed once; the sync's drift analysis must treat the
  wrapped HU amounts as unchanged so no product is re-synced for nothing
  (verify in S2.2).
- **The market list in code** is the S1 market record; S2.2 lands after
  S1's record exists, or introduces the record type itself.
