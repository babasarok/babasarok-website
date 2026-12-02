# Order pricing

Computes the price of an order item from its base price, selected configurable
field options, selected materials, and quantity. A
price is only surfaced once it can be fully computed; an unpriced part is
treated as contributing nothing rather than producing a partial price.

## Where the rules live

The line-pricing rules (price composition, length scaling, field visibility,
selection validation, forbidden material combinations) are implemented once, in
the shared folder `backend/src/shared/pricing` (imported by the site as
`@babasarok/pricing`, depending only on zod and the shared canonical schemas in
`backend/src/shared/product-definition`). The backend pricing strategy
and the order-line boundary call it; it prices a canonical `ProductDefinition`
plus the line's selections — never the line's variant
([ADR 0016](../adr/0016-one-variant-per-configurable-product.md)). An
axis field (non-color choice, toggle, material) without a selection
prices at its default (`nem` for a toggle, the first listed option
otherwise), as does a custom value naming no listed option; a selection the
field does not offer is unpriceable. The configurator's live price and the
server price start from the same selections. The site's configurator shows a
live unit price from the shared code (`src/lib/configurator/livePrice.ts`) and an
option breakdown from `src/lib/configurator/priceBreakdown.ts` (display only); every basket
and checkout amount is read from the Vendure order, and the set discount is a
server promotion.

Selection problems are structured (`field`, `code`, detail) and rendered by one
formatter; a selection is also refused when a material field carries fewer
colours than its `colorCount` requires (a `from-field` count is checked only
once the source field has a numeric answer). A forbidden material combination is
a multiset of material ids (`[X, X]` bans X on two fields; `[X, Y]` bans the pair
wherever they sit); the server refuses a line whose material picks (defaults
included) cover a rule — at add/adjust and as a `FORBIDDEN_COMBINATION`
`invalidReason` — and the package exposes the same rule to the configurator.

## Requirements

### The VAT mode (alanyi adómentes or 27% HU)

The shop is **alanyi adómentes** (AAM, Áfa tv. 187–195. §) while its yearly
revenue stays under the limit (20 M Ft in 2026, 22 M in 2027, 24 M in 2028):
no document carries VAT. The owner confirmed AAM for 2027 too (2026-12-02). The owner's switch is the channel's `vatMode`
custom field (`aam`, the default, or `standard` — the 27% HU rate once she
leaves the exemption); each order records the mode at placement
(`Order.vatMode`), and everything about that order follows the recorded
mode after a switch — its tax lines, every invoice line, the deposit line
and the refund corrections (`plugins/tax`).

The system SHALL carry a 27% HU `TaxRate` (Vendure stores `TaxRate.value` as a
percent — 27, not 0.27) for the channel's default zone and the catalog's tax
category, seeded idempotently at boot by the setup plugin (a stale value is
repaired, not left standing). The tax-line strategy applies it only under
`standard`; under `aam` an order line carries no tax line. Shipping methods
use the VAT-mode calculator (one `rate` argument, gross): its VAT follows the
order's mode (rows still on Vendure's default calculator move to it at boot,
keeping their rate). Stored prices stay gross either way, so no buyer-facing
amount changes. Under `standard` the order's tax summary shows the 27%
entries (product lines under the rate's name, the shipping line as "shipping
tax" — descriptions differ, so they never merge) with `taxBase + taxTotal`
summing to the gross total. The invoice builder sends `AAM` (net = gross, no
VAT; a line total that does not divide by its quantity splits into at most
two whole-forint unit prices) or the line's rate
([ADR 0021 §6](../adr/0021-barion-payment-integration.md)).

- **Scenario: An alanyi adómentes order**
  - WHEN an order is placed while the channel's mode is `aam`
  - THEN it records `aam`, its total equals its net, and its documents carry
    `AAM` lines
- **Scenario: The switch to 27%**
  - WHEN the owner switches the channel to `standard`
  - THEN orders placed afterwards extract 27% on lines and shipping and their
    documents carry 27%, while an order placed before keeps `AAM` on every
    later document and correction

Stored prices are the owner's prices without VAT while the shop is AAM. A
switch keeps them as they are and extracts the 27% from them (the buyer
price stays, her net drops). Whether prices rise with the switch is
**postponed (2026-12-02)**: decided at switch time, by raising prices in the
catalog; adding the VAT on top automatically would need the site's price
display and the configurator to follow the mode.

### Price part composition

The system SHALL compute an item's unit price as the sum of the product's base
price, the prices of all visible priced configurable fields, and the price of
each selected `material` field. A choice or toggle option's price counts only
when that option is selected; an input field's price applies while the field is
visible even when left empty. Each part's price MUST be rounded to whole units
before summing.

- **Scenario: Base price plus options**
  - WHEN a buyer selects priced options (e.g. a fabric variant, an extra
    toggle) on a product
  - THEN the item's unit price equals the base price plus the sum of the
    selected options' prices, each shown as a named line in the price
    breakdown
- **Scenario: Material prices**
  - WHEN a product has `material` fields and the buyer picks their materials
  - THEN each selected material contributes its price to the unit price, with
    one labeled line per `material` field (labeled by the field; an
    as-yet-unchosen material selection contributes nothing)

### Quantity

The system SHALL multiply the unit price by the item's quantity to obtain the
item's total price.

- **Scenario: Multiple units**
  - WHEN an item's quantity is greater than one
  - THEN the item total equals unit price times quantity

### Standalone product discount

**Dropped.** Per-product % discounts are retired (owner decision; no Tina
content ever sets `discount`, so behavior is unchanged). The dormant site
code goes away at cutover without a Vendure replacement, and the canonical
product model carries no discount field. Set discounts (below) are
unaffected.

### Length-based pricing

A product MAY be priced by length: a designated source field holds a length in
centimetres and the computed unit price is the per-meter price. The system
SHALL compute the unit price and total price scaled by the length in meters
when the length is known, and leave them undefined when it is not. The length
is a whole number of centimetres (the order line carries it as an integer); a
fractional length is not quotable. Prices are whole forints: the unit price of
a length-priced item is the per-meter price times the length in centimetres
divided by 100, rounded to whole forints once, and the line total is that unit
price times the quantity — no further rounding.

- **Scenario: Priced by length**
  - WHEN a length-priced product's source field holds a length value
  - THEN the unit price equals the per-meter price times the length in meters
    and the total price equals the per-meter price times length times
    quantity
- **Scenario: Missing length**
  - WHEN a length-priced product's source field has no valid length value
  - THEN the unit price and total price are not determined and no price is
    shown until a length is entered
- **Scenario: Whole-forint rounding**
  - WHEN the per-meter price times the length does not come out even
    (e.g. 995 Ft/m × 335 cm)
  - THEN the unit price is that product rounded to whole forints once
    (995 × 335 ÷ 100 → 3333 Ft) and the line total is that unit price times
    the quantity

### No product may be sold for 0 Ft

The build SHALL fail when a product has any form-reachable
configuration that prices at 0 Ft — i.e. the product could be submitted for
free. The enumeration mirrors the order form's reachability rules: only
visible fields (`depends_on`) count, radio/select/color selections are
required (a custom value where `allow_custom_value` is set counts as a 0-Ft
selection), every `material` field must have a material picked — each entry of
the field's `materials` list is one choice, and a choice is pruned when it
would complete a `banned_combinations` entry, mirroring the form's validation;
the colour selection is never enumerated, since it cannot change the price;
embroidery
is optional, and the length source field of
a length-priced product is judged by its per-meter price (any length would
then sell for 0 Ft).

- **Scenario: Free combination exists**
  - WHEN a product's base price plus every reachable selection
    yields 0 Ft for at least one complete configuration
  - THEN the build fails, naming the product and the offending combination(s)
- **Scenario: Length-priced product with 0 per-meter price**
  - WHEN a length-priced product's per-meter price is 0 Ft for some reachable
    option combination
  - THEN the build fails, since any length would sell for 0 Ft
- **Scenario: No free combination**
  - WHEN every form-reachable configuration of every product prices
    above 0 Ft
  - THEN the build succeeds

> **Transition note (ADR 0009/0010).** During the transition this rule is
> enforced twice with the same enumeration: by the site build (today) and by
> Vendure's product-definition validation on every definition save
> (`backend/src/plugins/product/`). The native variant's price is never
> charged: the server prices configured order lines itself — a custom
> `OrderItemPriceCalculationStrategy` computes the unit price from the
> canonical product definition and the order line's selections (a length in
> cm plus per-field picks — materials with their colors, embroidery text and
> thread color, input texts, color picks) — and a length-priced line without
> a length is rejected when the item is added or adjusted, with the strategy
> refusing to price it as the backstop. Never a 0 Ft line. The unit price
> of a non-length line is the base price plus the option prices of axis
> fields visible given the axis picks alone, plus the non-axis parts — a field hidden by `depends_on` contributes nothing, so no line
> charges for a selection the order form cannot offer (the length walk's
> per-meter price obeys the same rule). Visibility and orderability are one switch: the native
> product's `enabled` — the shop API serves only enabled products, so a
> disabled product is neither listed nor configurable (owner decision
> 2026-11; the definition carries no separate `orderable` flag). These
> rejections are Hungarian and name the product by its native name. An
> embroidery selection whose `colorId` is not a value code of the private
> `babasarok-thread-color` facet is rejected at the same boundary (ADR 0011
> decision 3; one lookup per add/adjust, only when the line carries an
> embroidery selection). The site
> never prices a basket itself: lines carry the server's unit price.

### Lines whose definition changed after they were added

#### Scenario: a stale line keeps its price

- **WHEN** a line already on the order can no longer be priced from its
  product's current definition (field/option/material removed)
- **THEN** every recalculation keeps the line's last unit price instead of
  failing, so unrelated mutations keep working
- **AND** adding a new line that cannot be priced is still refused

#### Scenario: a stale line blocks placing the order

- **WHEN** the order moves from `AddingItems` to `ArrangingPayment` while any
  line cannot be priced from its current definition
- **THEN** the transition is refused with a Hungarian message naming the
  product by its native name
- **AND** removing or adjusting the line clears the refusal

### Set discount application

Set discounts are flat forint deductions applied at basket level, not per line.
Each formed set instance (see the product-sets capability) removes its set's
flat amount once from the order total, clamped so it never exceeds the covered
units' charged subtotal. The allocation is computed in one global greedy pass
per basket: the single "Szett kedvezmény" promotion's condition reads all
discounted-set collections itself and takes no arguments, and exactly one such
promotion must exist — the condition refuses when more than one active
promotion uses it, so overlapping copies cannot double-count. Set deductions
are summed and subtracted from the order total. Set discounts are surfaced at
basket
level (the "set discounts" section listing each formed instance and the forint
it removes), not as per-line labels. The order email records, per formed
instance, the set title, its members, and
both the nominal and the actually applied (clamped) forint amount.

- **Scenario: Flat deduction**
  - WHEN a set instance forms in the basket
  - THEN the order total is reduced by the set's flat amount and the instance
    is listed in the basket-level set discounts section
- **Scenario: Clamped deduction**
  - WHEN a set instance's flat amount exceeds its covered units' charged
    subtotal
  - THEN only that subtotal is removed, and the email shows both the nominal
    and the applied amount
