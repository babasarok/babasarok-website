# Order pricing

Computes order item price from base price, selected configurable field options,
selected materials, quantity. Price surfaces only once fully computable;
unpriced part contributes nothing rather than partial price.

## Where the rules live

- Line-pricing rules (price composition, length scaling, field visibility,
  selection validation, forbidden material combinations) live once in
  `backend/src/shared/pricing` (imported by site as `@babasarok/pricing`;
  depends only on zod + shared canonical schemas in
  `backend/src/shared/product-definition`).
- Backend pricing strategy + order-line boundary call it; prices canonical
  `ProductDefinition` + line selections — never line's variant
  ([ADR 0016](../adr/0016-one-variant-per-configurable-product.md)).
- Axis field (non-color choice, toggle, material) without selection prices at
  default (`nem` toggle; first listed option otherwise), as does custom value
  naming no listed option; unoffered selection unpriceable.
- Configurator live price + server price start from same selections. Configurator
  shows live unit price from shared code (`src/lib/configurator/livePrice.ts`) +
  option breakdown (`src/lib/configurator/priceBreakdown.ts`, display only); every
  basket/checkout amount read from Vendure order; set discount = server promotion.
- Selection problems structured (`field`, `code`, detail), rendered by one
  formatter. Selection also refused when material field carries fewer colours than
  `colorCount` requires (`from-field` count checked only once source field has
  numeric answer).
- Forbidden material combination = multiset of material ids (`[X, X]` bans X on
  two fields; `[X, Y]` bans pair wherever they sit). Server refuses line whose
  material picks (defaults included) cover rule — at add/adjust and as
  `FORBIDDEN_COMBINATION` `invalidReason`; package exposes same rule to
  configurator.

## Requirements

### The VAT mode (alanyi adómentes or 27% HU)

- Shop is **alanyi adómentes** (AAM, Áfa tv. 187–195. §) while yearly revenue
  under limit (20 M Ft 2026, 22 M 2027, 24 M 2028): no document carries VAT. Owner
  confirmed AAM for 2027 too (2026-12-02).
- Owner switch = channel `vatMode` custom field (`aam` default, or `standard` —
  27% HU rate once she leaves exemption); each order records mode at placement
  (`Order.vatMode`); everything about that order follows recorded mode after
  switch — tax lines, every invoice line, deposit line, refund corrections
  (`plugins/tax`).
- SHALL carry 27% HU `TaxRate` (Vendure stores `TaxRate.value` as percent — 27,
  not 0.27) for channel default zone + catalog tax category, seeded idempotently
  at boot by setup plugin (stale value repaired).
- Tax-line strategy applies it only under `standard`; under `aam` order line
  carries no tax line.
- Shipping methods use VAT-mode calculator (one `rate` argument, gross): VAT
  follows order mode (rows still on Vendure default calculator move to it at boot,
  keeping rate).
- Stored prices stay gross either way → no buyer-facing amount changes. Under
  `standard`, order tax summary shows 27% entries (product lines under rate name;
  shipping line as "shipping tax" — descriptions differ, never merge) with
  `taxBase + taxTotal` summing to gross total.
- Invoice builder sends `AAM` (net = gross, no VAT; line total not divisible by
  quantity splits into ≤2 whole-forint unit prices) or line's rate
  ([ADR 0021 §6](../adr/0021-barion-payment-integration.md)).

- **Scenario: An alanyi adómentes order** — WHEN order placed while channel mode
  `aam` → records `aam`; total equals net; documents carry `AAM` lines.
- **Scenario: The switch to 27%** — WHEN owner switches channel to `standard` →
  later orders extract 27% on lines + shipping and documents carry 27%; earlier
  order keeps `AAM` on every later document + correction.

Stored prices = owner's prices without VAT while shop AAM. Switch keeps them and
extracts 27% (buyer price stays; her net drops). Whether prices rise with switch
is **postponed (2026-12-02)**: decided at switch time by raising catalog prices;
adding VAT on top automatically would need site price display + configurator to
follow mode.

### Price part composition

- Unit price = sum of product base price, prices of all visible priced
  configurable fields, price of each selected `material` field.
- Choice/toggle option price counts only when option selected; input field price
  applies while field visible even when empty.
- Each part's price MUST round to whole units before summing.

- **Scenario: Base price plus options** — WHEN buyer selects priced options (e.g.
  fabric variant, extra toggle) → unit price = base + selected option prices; each
  shown as named line in price breakdown.
- **Scenario: Material prices** — WHEN product has `material` fields and buyer
  picks materials → each selected material contributes its price, one labeled line
  per `material` field (labeled by field; unchosen material contributes nothing).

### Quantity

Multiply unit price by quantity for item total.

- **Scenario: Multiple units** — WHEN quantity >1 → item total = unit price ×
  quantity.

### Standalone product discount

**Dropped.** Per-product % discounts retired (owner decision; no Tina content ever
sets `discount`, behavior unchanged). Dormant site code goes away at cutover
without Vendure replacement; canonical product model carries no discount field.
Set discounts (below) unaffected.

### Length-based pricing

- Product MAY be priced by length: designated source field holds length in
  centimetres; computed unit price = per-meter price.
- Compute unit + total price scaled by length in meters when length known; leave
  undefined when not. Length whole centimetres (order line carries integer);
  fractional length not quotable.
- Prices whole forints: unit price = per-meter price × length cm ÷ 100, rounded to
  whole forints once; line total = that unit price × quantity — no further
  rounding.

- **Scenario: Priced by length** — WHEN length-priced product's source field
  holds length value → unit price = per-meter price × length in meters; total =
  per-meter price × length × quantity.
- **Scenario: Missing length** — WHEN source field has no valid length → unit +
  total undetermined; no price shown until length entered.
- **Scenario: Whole-forint rounding** — WHEN per-meter price × length not even
  (e.g. 995 Ft/m × 335 cm) → unit price rounded once (995 × 335 ÷ 100 → 3333 Ft);
  line total = unit price × quantity.

### No product may be sold for 0 Ft

Build SHALL fail when product has any form-reachable configuration pricing at 0 Ft
— i.e. could be submitted free. Enumeration mirrors order form reachability: only
visible fields (`depends_on`) count; radio/select/color selections required
(custom value where `allow_custom_value` set counts as 0-Ft selection); every
`material` field must have material picked — each entry of `materials` is one
choice, pruned when completing `banned_combinations` entry, mirroring form
validation; colour selection never enumerated (cannot change price); embroidery
optional; length source field of length-priced product judged by per-meter price
(any length would sell for 0 Ft).

- **Scenario: Free combination exists** — WHEN base price + every reachable
  selection yields 0 Ft for at least one complete configuration → build fails,
  naming product + offending combination(s).
- **Scenario: Length-priced product with 0 per-meter price** — WHEN per-meter
  price is 0 Ft for some reachable option combination → build fails (any length
  sells for 0 Ft).
- **Scenario: No free combination** — WHEN every form-reachable configuration of
  every product prices above 0 Ft → build succeeds.

> **Transition note (ADR 0009/0010).** Rule enforced twice with same enumeration:
> by site build (today) + Vendure product-definition validation on every
> definition save (`backend/src/plugins/product/`). Native variant price never
> charged: server prices configured order lines itself — custom
> `OrderItemPriceCalculationStrategy` computes unit price from canonical definition
> + line selections (length cm + per-field picks: materials with colours,
> embroidery text + thread colour, input texts, colour picks); length-priced line
> without length rejected at add/adjust, strategy refusing to price it as
> backstop. Never 0 Ft line. Non-length line unit price = base + option prices of
> axis fields visible given axis picks alone + non-axis parts — field hidden by
> `depends_on` contributes nothing, so no line charges for selection order form
> cannot offer (length walk per-meter price obeys same rule). Visibility and
> orderability one switch: native product `enabled` — shop API serves only enabled
> products, disabled product neither listed nor configurable (owner decision
> 2026-11; definition carries no separate `orderable` flag). Rejections Hungarian,
> name product by native name. Embroidery selection whose `colorId` not value code
> of private `babasarok-thread-color` facet rejected at same boundary (ADR 0011
> decision 3; one lookup per add/adjust, only when line carries embroidery
> selection). Site never prices basket itself: lines carry server unit price.

### Lines whose definition changed after they were added

**Scenario: a stale line keeps its price** — WHEN line already on order can no
longer be priced from product's current definition (field/option/material
removed) → every recalculation keeps line's last unit price instead of failing,
so unrelated mutations keep working; adding new unpriced line still refused.

**Scenario: a stale line blocks placing the order** — WHEN order moves from
`AddingItems` to `ArrangingPayment` while any line cannot be priced from current
definition → transition refused with Hungarian message naming product by native
name; removing/adjusting line clears refusal.

### Set discount application

- Set discounts = flat forint deductions at basket level, not per line. Each
  formed set instance (product-sets capability) removes set's flat amount once
  from order total, clamped to covered units' charged subtotal.
- Allocation computed in one global greedy pass per basket: single "Szett
  kedvezmény" promotion condition reads all discounted-set collections itself and
  takes no arguments; exactly one such promotion must exist — condition refuses
  when >1 active promotion uses it, so overlapping copies cannot double-count.
- Set deductions summed and subtracted from order total. Surfaced at basket level
  ("set discounts" section listing each formed instance + forint removed), not
  per-line labels.
- Order email records, per formed instance: set title, members, nominal + actually
  applied (clamped) forint amount.

- **Scenario: Flat deduction** — WHEN set instance forms in basket → order total
  reduced by set's flat amount; instance listed in basket-level set discounts
  section.
- **Scenario: Clamped deduction** — WHEN instance's flat amount exceeds covered
  units' charged subtotal → only subtotal removed; email shows nominal + applied
  amount.
