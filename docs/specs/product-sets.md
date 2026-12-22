# Product sets

Lets shop group products into sets carrying a single flat forint discount, detect
which basket lines form a set (material-gated, allocated per set per unit), and
surface formed set discounts to buyer at basket level.

> **Transition note (ADR 0014).** Since promotions step (roadmap epic 2),
> set-discount model lives entirely in Vendure Promotions: each discounted set =
> one active Promotion — condition (`babasarok-product-set-members`) args list
> member products; action (`babasarok-product-set-discount`) arg is flat forint
> amount; promotion's Hungarian name = set label. Material gating = condition's
> built-in behavior: derives each basket line's material picks + colors from
> order-line `selections` (unpicked material field counts as first listed material,
> as in pricing; ADR 0016) — a line whose required colors missing/unprovable, or
> whose selections definition doesn't offer, forms no instance. Two active set
> promotions must not share product (enforced at save, refused at runtime); no set
> hidden in Collections any more — related-items groups are private top-level
> Collections (label = collection name; members = native `product-id-filter`).
> Degenerate groups (<2 members, no amount) ignored with report, not thrown.
> Checkout renders set section + per-line set state from shop API
> (`Order.setDiscounts`, `OrderLine.setState`) through one adapter in
> `src/lib/basket/setDiscounts.ts`, never recomputing allocation in browser; renders
> nothing until API exposes those fields. Per-line status surfacing (active /
> pending-partner / pending-material with material sync), related-items
> presentation, email's per-instance provenance are Vendure-owned data.
>
> Ready-made products (no definition, product-catalog spec) out of scope for sets +
> related items (owner decision, ADR 0019): ready-made line carries no material
> picks, never forms set instance even when set lists its product; storefront never
> shows one as set/related member.

## Requirements

### Product set content model

- Set = Promotion whose condition args list member products; action arg = optional
  flat forint discount amount (positive integer). Promotion's Hungarian name = set
  title.
- Promotion without set action, disabled, or zero amount is not a set: grants no
  discount; members surface as related items (cross-sell) only through a
  related-items collection.

- **Scenario: Defining a set** — WHEN owner creates Promotion with set condition
  (members), set action (Ft amount), Hungarian name → group loads as set whose
  formed instances each remove that flat amount.
- **Scenario: Promotion without the set action or amount** — WHEN promotion has
  set condition but no set action (or zero amount) → grants no set discount; its
  members earn no set discount.
- **Scenario: Overlapping sets are refused** — WHEN second active set promotion
  lists product an active set promotion already lists → save rejected with
  Hungarian message; runtime allocation refuses to apply rather than double-count.

### Set discount resolution

- SHALL NOT apply >1 set discount to same basket unit.
- Overlapping membership refused at save (content model) → each product belongs to
  at most one discounted set; allocation still treats whole basket as one unit
  budget per set.

- **Scenario: Product in multiple sets** — WHEN two active set promotions would
  list same product → second cannot be saved while first active.
- **Scenario: Product in no set** — WHEN basket product is member of no discounted
  set → earns no set discount.

### Material-gated set detection

Two basket lines of different set-member products count towards same set only when
selected material values (picks of their `material` fields) compatible: smaller
selection subset of larger (every selected material id + colors appears identically
— at least as often — on other, compared order-independently). Material counts need
not equal. Lines without material selections match trivially.

- **Scenario: Subset materials match** — WHEN two set members in basket share
  materials and smaller selection contained in larger (e.g. one-fabric blanket +
  two-fabric nest sharing that fabric) → count towards set.
- **Scenario: Non-subset materials do not match** — WHEN two set members' material
  selections neither identical nor subset-related (e.g. blanket in fabric nest
  doesn't use) → don't count; line reports pending-material state offering to sync
  materials when possible.
- **Scenario: Same product is not a partner** — WHEN two lines of same set product
  in basket → don't pair with each other towards set.

### Set discount instances and allocation

**Set discount instance** = one unit each of ≥2 distinct set members whose
materials pairwise compatible. Allocate each set's units across whole basket in one
greedy pass per set: repeatedly form maximal instance (one available unit from each
distinct compatible member; among interchangeable units prefer one leaving most
members joinable, then most valuable unit, then basket order), consuming units
within set — partner line covers no more set instances than it has units. Leftover
units earn no set discount. Each formed instance removes set's flat forint amount
once, clamped to covered units' charged subtotal.

- **Scenario: Partner line cap** — WHEN basket holds two lines of set member A +
  one line of set member B with matching materials → exactly one set instance
  formed (single B unit pairs with one A unit); remaining A unit earns no set
  discount.
- **Scenario: Partners consumed by other lines** — WHEN item's matching partners
  all allocated to other lines → item reports pending-partner state, not active
  discount.
- **Scenario: Deduction clamped to the covered subtotal** — WHEN formed instance's
  flat amount exceeds charged subtotal of covered units → instance removes only
  that subtotal, never below zero.

### Set status surfacing

- Basket/checkout SHALL show "set discounts" section listing each formed instance
  (set title, flat forint amount removed, which lines/units belong to it), no
  per-line discount labels.
- Flat discount figure appears only in basket-level section, never product page or
  per line.
- Each basket line SHALL additionally surface set state: active discount (winning
  set + covered count); pending-partner (matching set sibling not in basket / all
  matching units already allocated); pending-material (sibling present but
  materials differ; one-click material sync offered when sibling's materials
  available on line).
- Shop API SHALL expose this from same allocation set promotion applies (never
  second computation): `Order.setDiscounts` lists formed instances (group id,
  Hungarian title, amount actually removed after clamp, member order lines with unit
  counts); `OrderLine.setState` carries each line's state (`ACTIVE` with winning set +
  covered units; `PENDING_PARTNER`; `PENDING_MATERIAL` with
  `materialSyncFromLineId` set when partner line's material picks all offered on
  line, else null; null for lines in no set).
- Fields reflect every active set promotion whose member products disjoint; while
  disjointness violated allocation refuses to apply and fields empty.
- Product configurator SHALL offer to add related set members; SHALL present
  members of any related-items collection product belongs to as separate "related
  items" list per group.
- Links to set member's page carry current item's materials, preselected on fields
  of same name; every member + related-item link stays in page language.
- While page shows untouched fresh item (on arrival, or after add reset it) and
  basket holds line of this product, sibling's configure button saves nothing and
  carries product's latest basket line's materials instead.

- **Scenario: Configure sibling after the page reset** — WHEN buyer adds set member
  from fresh page then clicks sibling's configure button on reset (or reloaded)
  page → nothing saved; sibling page opens with added product's latest basket line
  materials preselected; basket still holds exactly that line.
- **Scenario: Basket-level instance list** — WHEN set instances formed in basket →
  checkout lists each instance with set title, forint amount removed, member lines +
  unit counts.
- **Scenario: Pending partner hint** — WHEN set member in basket but no matching
  partner → line shows hint set discount pending + offers set's related members,
  each linking to page with line's materials preselected on same-named fields.
- **Scenario: One-click material sync** — WHEN pending-material line's partner picks
  materials on fields line offers by same field name → UI offers one-click action
  copying partner's material selection onto line's matching fields.
- **Scenario: Related items for a related collection** — WHEN product belongs to
  ≥1 related-items collections → page shows those collections' other members as
  related items, one separate list per collection, no discount figure.
