# ADR 0023 — Per-storefront prices in the canonical definition, and storefront assignment

Status: proposed (2026-12-03; decision 5 revised 2026-12-05 — storefront
membership became an explicit owner act for configurable products too, see
[ADR 0022 decision 9's revision](0022-channel-per-market-rollout.md))

Part of epic 9, slice S2 of
[ADR 0022](0022-channel-per-market-rollout.md) (one channel per storefront; the
foreign storefront is the EUR one). The owner decided the storage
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
  added to the EUR storefront would sell for 15 000 € (or 150.00 € with EUR in
  cents) until corrected. The stock dashboard reaches this through three
  UI paths — the product page, the product list's and the variant list's
  bulk actions — all calling `assignProductsToChannel` or
  `assignProductVariantsToChannel` (`product.api.graphql:55,61`).
- Definition shape changes have precedent as data migrations
  (`localized-definition-text`, `drop-product-definition-*`).

## Priorities (ranked)

1. **No product is sold in a storefront at a price the owner did not type for
   that storefront.** No HUF number ever reaches a EUR price.
2. **The HU storefront's behavior and output stay unchanged.**
3. **The shared pricing code, the site configurator and the basket stay
   untouched** — the storefront dimension is resolved before them.
4. **No stale or orphaned storefront prices are representable.**
5. **The owner's editing stays one place per price.**

## Options

### A. Do nothing / not now

EUR-storefront configurable products cannot be priced at all. Rejected: S2
blocks the EUR storefront.

### B. HU amounts in place, other storefronts as overlays

Each other storefront gets a separate price sheet keyed by field id and option
value. No migration — but renaming or removing a field or option leaves
orphaned or missing overlay entries (fails priority 4), and the HU storefront
becomes a special case.

### C. Every amount carries its per-storefront values (chosen)

Each amount becomes a per-storefront value set, e.g.
`price: { hu: 1500, eur: 650 }`. Deleting an option deletes its EUR price
with it; nothing can point at a field or option that no longer exists. One
data migration wraps the existing amounts.

## Decision

1. **Storage: per-storefront amounts (option C).** Every amount in the stored
   definition is a `StorefrontMoney` — a value per storefront code, the HU storefront
   required, other storefronts optional. Storefront codes are the storefront records'
   codes (ADR 0022 decision 1), so the type is closed over the known
   storefronts. Amounts are in each storefront currency's minor units (ADR 0022
   decision 8): HUF whole forints, EUR cents. One data migration wraps
   every existing amount as `{ hu: <amount> }` and recomputes the
   revisions.
2. **Projection at the two read points.** A pure function
   `definitionForStorefront(stored, storefront)` returns today's flat
   `ProductDefinition` with that storefront's amounts, or nothing when the
   storefront is not fully priced. `valueVariantLine` and the shop
   `productDefinition` field apply it with the request's storefront;
   `ProductDefinitionSchema` stays the projected (flat) shape, so the
   shared pricing code, the site and its schemas are unchanged, and the HU
   projection is byte-identical to today's output (unit-tested against the
   existing fixtures). The stored shape gets its own schema and type, so
   the compiler separates the two.
3. **Incomplete storefront prices: allowed and warned (owner decision).** A
   definition is priced for a storefront only when every amount carries that
   storefront. A partly priced storefront saves; the product is not sold in that
   storefront, and the dashboard shows "EUR prices missing" on the definition
   list and the product page. The 0 Ft save rule runs per fully priced
   storefront.
   _Revised 2026-12-14: the length-pricing source field's option prices are not
   amounts. The source field carries no buyer-facing price — the line valuation
   skips it (it scales, it does not price) and the editor hides its price
   inputs — so its options' prices never make a storefront incomplete; the
   projection fills them with 0 and the completeness check ignores them._
4. **Editing.** Every price input shows one field per storefront, side by
   side, labelled with the storefront's currency; a "copy prices from another
   storefront" action fills a storefront from another (for a storefront split).
5. **Storefront membership follows the prices — as a gate, not a trigger.**
   _Revised 2026-12-05 (M17): the sync no longer assigns or removes; the
   owner does, from the product page's storefront card. What remains of this
   decision is the gate: full pricing is still the precondition of selling
   in a storefront, now enforced at the assignment action and the definition
   update instead of the sync._
   _Revised 2026-12-07 (ADR 0025): HU is no longer automatic either.
   Products of both kinds join every storefront, HU included, only through
   the card, which also removes; a variant created later joins no
   storefront until added there. The sync runs in the default channel: it
   writes the generated variant's default-channel price row with the HU
   price (the reference row) and rewrites the price row of every storefront
   the product is in from the definition — it never changes memberships —
   and the staleness check compares the default-channel row plus every
   storefront price row the variant has._
   - **Configurable products:** the definition sync never assigns the
     product to a storefront's channel and never removes it. Assignment and
     removal are the owner's card actions; assignment is refused while the
     definition is not fully priced for the storefront, and a definition
     update that would leave an assigned product's pricing incomplete is
     refused, naming the missing amounts. The sync's remaining duty is the
     price write: while the product is assigned, each definition save
     updates that channel's variant row from the storefront's base price
     (display data, as today). The stock assignment paths are never used
     for them.
   - **Ready-made products: the price is entered when the product is added
     to a storefront.** An "Add to <storefront>" dialog on the product page lists
     every variant with a required, empty price field in the storefront's
     currency; saving runs one server call that assigns the product and
     its variants and writes the typed prices in one transaction. A variant
     created later is not in the storefront (so not sold there) until added
     through the same dialog; the product page shows "1 variant not in
     <storefront>". Changing a storefront price later is the card's
     "Árak módosítása…" action (ADR 0025). _Superseded in part by ADR
     0025: the card also lists HU, adds to and removes from every
     storefront._
6. **A guard makes the wrong paths impossible.** An admin-API interceptor
   (precedent: `set-promotion-guard.interceptor.ts`) refuses
   `assignProductsToChannel` and `assignProductVariantsToChannel` targeting
   a storefront channel, and `createProduct` / `createProductVariants` in a
   storefront channel's context (ADR 0022 decision 6). The refusal says what
   is wrong — the creation refusals point to the default channel, the
   assignment refusals to "Add to <storefront>" on the product page. No
   confirmed flag on prices is needed: a storefront price exists only if the
   owner typed it.

## Rollout plan

Slices; each shippable on its own, S2.1 first.

- **S2.1 — projection**: `definitionForStorefront` with unit tests, applied at
  both read points for the HU storefront only (stored data still flat). No
  visible change; the tests prove the HU output is identical.
- **S2.2 — storage**: the per-storefront stored schema and type, the migration
  (rehearsed on a production copy), the completeness rule, the per-storefront
  0 Ft rule, audit formatting per currency.
- **S2.3 — editor**: per-storefront inputs, the copy action, the "prices
  missing" warnings.
- **S2.4 — membership**: the sync's storefront assignment and variant rows;
  the "Add to <storefront>" dialog and its server call; the guard.
- **S2.5 — seam tests** (backend integration): the same configuration
  priced in the HU and EUR channels; a partly priced product refused in the
  EUR storefront; the stock assignment call refused by the guard; a ready-made
  product added through the dialog sells at the typed price.

S2.1–S2.3 need no storefront channel; S2.4–S2.5 need S1's dark channel and
S0a's currency helper.

## Risks

- **The editor is the largest change** (about 2 500 lines across the two
  configurator files); S2.3 is sized as its own slice, with the stored
  shape already landed so it can proceed field kind by field kind.
- **The migration touches every definition.** Recomputed revisions mark
  every product changed once; the sync's drift analysis must treat the
  wrapped HU amounts as unchanged so no product is re-synced for nothing
  (verify in S2.2).
- **The storefront list in code** is the S1 storefront record; S2.2 lands after
  S1's record exists, or introduces the record type itself.
