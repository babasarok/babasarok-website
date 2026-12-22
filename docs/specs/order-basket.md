# Order basket

Holds buyer's in-progress order as Vendure active order (product lines with
quantities, field values, material selections), so selections survive reloads
and revisits and every amount comes from server
([ADR 0013](../adr/0013-checkout-on-the-native-vendure-order-flow.md)).

## Requirements

### Basket lines

- Basket = Vendure active order of guest session; each line references product's
  one native variant (ADR 0016) with order-line custom fields `selections`
  (buyer field values incl. `material` picks + colours, as JSON) and `lengthCm`
  (length-priced products).
- Lines change via `addItemToOrder`, `adjustOrderLine`, `removeOrderLine`; price =
  server pricing strategy unit price; order exposes each line's
  `unitPriceWithTax`, totals, `currencyCode` (nothing currency-specific).
- Ready-made product variant line (no definition, product-catalog spec) carries
  `selections: "{}"`, priced from variant; valid while product enabled + saleable
  stock covers quantity.
- Ready-made product with option groups adds picked variant, so lines differ by
  variant; basket lists its options as "group: option" rows like a configurator
  line. Editing to another variant replaces line (new added, old removed), as
  changing configurator selections does.

- **Scenario: Picking a ready-made option** — WHEN buyer picks "L" on ready-made
  product with sizes and adds → order holds L-variant line at that variant's
  price, shown with "Méret: L" row.
- **Scenario: Adding a product** — WHEN buyer configures product (quantity,
  options, materials) and adds → order holds line for product's variant with
  those `selections`, priced by server.
- **Scenario: Adding a duplicate line** — WHEN buyer adds line identical to an
  existing one (same product, `selections`, `lengthCm`) → quantities merge into
  one line.
- **Scenario: Removing a line** — WHEN buyer removes product → order no longer
  holds line for that selection.
- **Scenario: Set discount** — WHEN lines form discounted product set
  (product-sets spec) → set promotion applies on active order, shows in line
  discounts + order totals.

### Discount codes

- Discount code = native Vendure promotion with coupon code, created by owner on
  stock Promotions page in storefront channel (one-time codes: usage limit 1, end
  date, stock "order percentage" action).
- Buyer applies code (`applyCouponCode`, case-insensitive) / removes it
  (`removeCouponCode`) from editable summary; unknown, expired or used-up code
  refused with message naming which.
- Percentage taken from subtotal after set discounts, never delivery price; stacks
  with set discounts.
- Summary lists subtotal before non-set discounts; one row per applied non-set
  promotion (labeled `"Kedvezmény (<KÓD>)"` for coupon codes or promotion name
  for automatic ones) with amount; delivery (original shipping struck through +
  shipping promotion name when free or partially discounted); total.
- Applied coupon yielding 0 discount due to unmet conditions: coupon field notes
  that under code chip.
- Mini-basket + editable checkout summary render progress nudges for unmet
  conditional catalog promotions (order-amount thresholds, multi-buy quantities,
  Buy X Get Y, unlocked cross-sell offers).
- Basket/checkout line cards show original line price struck through beside
  discounted price whenever line-level promotion reduces it.
- One-use code counts used once its order is placed (including awaiting payment),
  so second basket cannot apply it.

- **Scenario: Applying a code** — WHEN buyer applies valid 10% code → total drops
  by 10% of subtotal after set discounts; summary shows code's discount row.
- **Scenario: Refused code** — WHEN buyer applies unknown, expired or already
  used code → nothing changes; summary names reason.
- **Scenario: One use** — WHEN order with one-use code placed → applying it to
  another basket refused as used.

### Shop-API line validation

- Refuse (Hungarian buyer-facing message naming product) an order line whose
  `selections` product's fields cannot accept.
- Refused: unknown field id; record kind not fitting its field (input → `input`,
  choice → `option`/`custom`, toggle → `option`, material → `material`,
  embroidery → `embroidery`); choice option/toggle value not offered; `custom`
  on choice without `customValue`, or custom/input/embroidery value breaking
  field pattern; material whose colour list lacks picked colour, or repeated
  colour; input/custom/embroidery text >200 chars; material picks (unpicked
  material field counts as first listed material) completing forbidden combo.
- `lengthCm` = whole number 1–10,000 (100 m); Vendure refuses outside.
- Refusal reaches site as `OrderInterceptorError` whose `interceptorError` field
  carries Hungarian message (not generic `message`).

- **Scenario: Foreign colour** — WHEN line picks colour referenced material
  doesn't offer → add/adjust refused.

### Basket persistence

- Basket server-side as active order, identified by bearer session token shop API
  returns (`vendure-auth-token` response header).
- Site stores one token per storefront in localStorage under
  storefront-specific versioned keys; switching storefronts shows that
  storefront's active order rather than moving/clearing other basket.
- Selections/quantities never persisted client-side; contact details never kept
  in browser (live on active order, see order-submission spec).
- Only other stored value: per storefront + order line in sessionStorage, unit
  price product page showed when added (for price-change notice only).
- Pre-cutover client baskets dropped (old key removed once), not migrated.

- **Scenario: Reload restores the basket** — WHEN buyer with stored token returns
  → `activeOrder` returns their order; lines shown.
- **Scenario: Stale or corrupt token** — WHEN stored token rejected or order no
  longer active → discarded; basket starts empty.
- **Scenario: Storage unavailable** — WHEN localStorage unavailable (e.g.
  blocked) → basket works in-session without persisting or erroring.
- **Scenario: Switching storefronts** — WHEN buyer switches to another
  storefront and back → each restores own active order + shown-price snapshots;
  other basket not exposed.

### Stale lines

- Every shop-API `OrderLine` exposes `invalidReason`: refusal (`code` + explaining
  values, shared `Refusal` schema; null when fine): `VARIANT_UNAVAILABLE` (variant
  disabled/deleted), `OUT_OF_STOCK` (saleable stock no longer covers quantity,
  ready-made), else code of whatever no longer fits definition or cannot be
  priced (e.g. `VALUE_NOT_OFFERED`, `SELECTION_INVALID` with nested reason,
  `LENGTH_MISSING`).
- Site words every code from locale files in page language.
- Line keeps price from add/last adjust; site compares `unitPriceWithTax` with
  price its page showed.
- Placing order with invalid line refused (order-submission spec); at checkout
  transition stock check additionally runs under row lock with stock allocation,
  so two simultaneous checkouts can't both take last unit — native check's
  translated message may surface there instead of coded refusal.

- **Scenario: Option withdrawn after adding** — WHEN owner removes option a
  basket line selected → `invalidReason` refusal names field + withdrawn value;
  removing or re-adjusting clears it.
- **Scenario: Ready-made unit taken by another order** — WHEN single unit taken
  by placed order while basket holds line → `invalidReason` `OUT_OF_STOCK` naming
  product; checkout blocked until line removed.
- **Scenario: A placed order's own unit** — WHEN placed order awaiting Barion
  payment holds last unit → own line has no `OUT_OF_STOCK` (unit allocated to that
  order, not taken from it).
- **Scenario: Price changed on a stale page** — WHEN line added from page showing
  older price → line carries server price; site shows difference (product page
  after adding + checkout line) instead of silently accepting.
- **Scenario: Invalid line at checkout** — WHEN line has `invalidReason` →
  checkout marks it, can edit (re-open from `selections`) or remove; placing
  blocked until resolved.
- **Scenario: Refused add** — WHEN shop API refuses add (stale page, withdrawn
  option) → product page shows server's Hungarian reason + offers reload.

### Editing a line

- Edit via product page `?line=<order line id>`, prefilled from `selections` +
  quantity.
- Unchanged configuration → adjusts quantity; otherwise adds new configuration
  then removes old line (Vendure cannot change custom fields in place), so refused
  add leaves old line intact.
- After successful add from fresh page: configurator resets to fresh item (default
  options, quantity 1); `?line=` / `?syncFrom=` drop from URL.
- When already editing line (opened via `?line=`): saving keeps page as placed
  line's edit page — quantity + URL follow placed line; button reads `Kosár
  frissítése` again.

- **Scenario: Fresh configurator after adding** — WHEN buyer adds line from
  product page not editing line → configurator resets to fresh item; URL has no
  `?line=`; button reads `Kosárba`; second line requires new configuration.
- **Scenario: Edit mode survives saving** — WHEN buyer opens `?line=` deep link
  and saves update → page stays that line's edit page: button `Kosár frissítése`,
  URL carries placed line id, warns before leaving with unsaved changes.

### Shared live basket

- Single live basket view shared by every order UI on page (product
  configurators, nav basket, checkout form), reflecting active order + updating
  immediately on any change.
- Changes in another browser tab MUST be picked up.

- **Scenario: Cross-island update** — WHEN buyer adds product on product page →
  nav basket count + any other order UI update without reload.
- **Scenario: Cross-tab update** — WHEN basket changes in another tab → order
  UIs in this tab update.

### Navigation basket

- Header shows basket indicator on all pages except checkout: total basket units,
  links to checkout.

- **Scenario: Header count** — WHEN basket contains units → header shows basket
  link with total count.
- **Scenario: On the checkout page** — WHEN visitor on checkout → header hides
  basket indicator.
