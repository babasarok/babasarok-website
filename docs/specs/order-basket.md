# Order basket

Holds the buyer's in-progress order as the Vendure active order (product lines
with quantities, field values and material selections), so selections survive
reloads and revisits and every amount comes from the server
([ADR 0013](../adr/0013-checkout-on-the-native-vendure-order-flow.md)).

## Requirements

### Basket lines

The system SHALL represent the basket as the Vendure active order of a guest
session, each line referencing the product's one native variant (ADR 0016) and
carrying order-line custom fields `selections` (buyer's field values, including
`material` picks and colours, as JSON) and `lengthCm` (length-priced products).
Lines change via `addItemToOrder`, `adjustOrderLine` and `removeOrderLine`;
price is the server pricing strategy's unit price, and the order exposes each
line's `unitPriceWithTax`, totals and `currencyCode` (nothing is
currency-specific). A line on a ready-made product's variant (no definition,
product-catalog spec) carries `selections: "{}"` and is priced from the variant;
valid while the product is enabled and saleable stock covers quantity. A
ready-made product with option groups adds the picked variant, so lines differ
by variant; the basket lists its options as "group: option" rows like a
configurator line. Editing to another variant replaces the line (new line
added, old removed), as changing configurator selections does.

- **Scenario: Picking a ready-made option**
  - WHEN a buyer picks "L" on a ready-made product with sizes and adds it
  - THEN the order holds an L-variant line at that variant's price, shown with
    a "Méret: L" row
- **Scenario: Adding a product**
  - WHEN a buyer configures a product (quantity, options, materials) and adds it
  - THEN the order holds a line for the product's variant carrying those
    `selections`, priced by the server
- **Scenario: Adding a duplicate line**
  - WHEN a buyer adds a line identical to an existing one (same product,
    `selections` and `lengthCm`)
  - THEN quantities merge into one line
- **Scenario: Removing a line**
  - WHEN a buyer removes a product from the order
  - THEN the order no longer holds a line for that selection
- **Scenario: Set discount**
  - WHEN lines form a discounted product set (product-sets spec)
  - THEN the set promotion applies on the active order and shows in line
    discounts and order totals

### Discount codes

A discount code is a native Vendure promotion with a coupon code, created by
the owner on the stock Promotions page in the storefront's channel (one-time
codes: usage limit 1, end date, stock "order percentage" action). The system
SHALL let the buyer apply a code to the active order (`applyCouponCode`,
case-insensitive) and remove it (`removeCouponCode`) from the editable summary,
and SHALL refuse an unknown, expired or used-up code with a message naming
which. The percentage is taken from the subtotal after set discounts and never
from delivery price; it stacks with set discounts. The summary lists subtotal
before non-set discounts, one row per applied non-set promotion (labeled
`"Kedvezmény (<KÓD>)"` for coupon codes or the promotion's name for automatic
ones) with its amount, delivery (original shipping struck through and the
shipping promotion's name when free or partially discounted) and total. When
an applied code currently yields 0 discount because conditions are unmet, the
coupon field notes that under the code chip. Mini-basket and editable checkout
summary render progress nudges for unmet conditional catalog promotions
(order-amount thresholds, multi-buy quantities, Buy X Get Y, unlocked cross-sell
offers). Basket and checkout line cards show original line price struck through
beside the discounted price whenever a line-level promotion reduces it. A
one-use code counts as used once its order is placed (including an order
awaiting payment), so a second basket cannot apply it.

- **Scenario: Applying a code**
  - WHEN the buyer applies a valid 10% code to a basket
  - THEN the order total drops by 10% of subtotal after set discounts and the
    summary shows the code's discount row
- **Scenario: Refused code**
  - WHEN the buyer applies an unknown, expired or already used code
  - THEN nothing changes and the summary names the reason
- **Scenario: One use**
  - WHEN an order carrying a one-use code has been placed
  - THEN applying it to another basket is refused as used

### Shop-API line validation

The system SHALL refuse, with a Hungarian buyer-facing message naming the
product, an order line whose `selections` the product's fields cannot accept.
Refused: unknown field id; record kind not fitting its field (input → `input`,
choice → `option`/`custom`, toggle → `option`, material → `material`,
embroidery → `embroidery`); a choice option or toggle value not offered; a
`custom` value on a choice without `customValue`, or any custom/input/embroidery
value breaking the field's pattern; a material whose colour list lacks a picked
colour, or a repeated colour; input, custom or embroidery text over 200
characters; material picks (an unpicked material field counts as its first
listed material) completing a forbidden combo. `lengthCm` is a whole number from
1 to 10,000 (100 m); Vendure refuses values outside it. The refusal reaches the
site as an `OrderInterceptorError` whose `interceptorError` field carries the
Hungarian message (not its generic `message`).

- **Scenario: Foreign colour**
  - WHEN a line picks a colour the referenced material does not offer
  - THEN adding or adjusting the line is refused

### Basket persistence

The system SHALL keep the basket server-side as the active order, identified by
the bearer session token the shop API returns (`vendure-auth-token` response
header). The site SHALL store one token per storefront in browser localStorage
under storefront-specific versioned keys; switching storefronts shows that
storefront's active order rather than moving or clearing the other basket.
Selections and quantities are never persisted client-side, and contact details
are never kept in the browser (they live on the active order, see
order-submission spec). The only other stored value is, per storefront and order
line in sessionStorage, the unit price the product page showed when added (for
the price-change notice only). Client baskets from before cutover are dropped
(old key removed once), not migrated.

- **Scenario: Reload restores the basket**
  - WHEN a buyer with a stored session token returns
  - THEN `activeOrder` returns their order and the lines are shown
- **Scenario: Stale or corrupt token**
  - WHEN the stored token is rejected or its order is no longer active
  - THEN it is discarded and the basket starts empty
- **Scenario: Storage unavailable**
  - WHEN localStorage is unavailable (e.g. blocked)
  - THEN the basket still works in-session without persisting or erroring
- **Scenario: Switching storefronts**
  - WHEN a buyer switches to another storefront and later switches back
  - THEN each restores its own active order and shown-price snapshots without
    exposing the other basket

### Stale lines

The system SHALL expose on every shop-API `OrderLine` an `invalidReason`, a
refusal (a `code` plus explaining values, shared `Refusal` schema; null when
the line is fine): `VARIANT_UNAVAILABLE` when the variant is disabled or
deleted, `OUT_OF_STOCK` when saleable stock no longer covers quantity
(ready-made products), otherwise the code of whatever no longer fits the
definition or cannot be priced (e.g. `VALUE_NOT_OFFERED`, `SELECTION_INVALID`
with a nested reason, `LENGTH_MISSING`). The site words every code from locale
files in the page's language. A line keeps the price it had when added or last
adjusted; the site compares `unitPriceWithTax` with the price its page showed.
Placing an order with an invalid line is refused (order-submission spec); at the
checkout transition the stock check additionally runs under a row lock with
stock allocation, so two simultaneous checkouts cannot both take the last unit —
the native check's translated message may surface there instead of the coded
refusal.

- **Scenario: Option withdrawn after adding**
  - WHEN the owner removes an option a basket line selected
  - THEN `invalidReason` is a refusal naming the field and withdrawn value, and
    removing or re-adjusting the line clears it
- **Scenario: Ready-made unit taken by another order**
  - WHEN the single unit of a ready-made product is taken by a placed order
    while a basket holds a line for it
  - THEN `invalidReason` is `OUT_OF_STOCK` naming the product, and checkout is
    blocked until the line is removed
- **Scenario: A placed order's own unit**
  - WHEN a placed order awaiting Barion payment holds the last unit of a
    ready-made product
  - THEN its own line has no `OUT_OF_STOCK` — the unit is allocated to that
    order, not taken from it
- **Scenario: Price changed on a stale page**
  - WHEN a line is added from a page showing an older price
  - THEN the line carries the server price and the site shows the difference
    (on the product page after adding and on the checkout line) rather than
    silently accepting it
- **Scenario: Invalid line at checkout**
  - WHEN a line has an `invalidReason`
  - THEN checkout marks it with the message, it can be edited (re-opened from
    its `selections`) or removed, and placing the order is blocked until resolved
- **Scenario: Refused add**
  - WHEN the shop API refuses an add (stale page, withdrawn option)
  - THEN the product page shows the server's Hungarian reason and offers to
    reload

### Editing a line

The system SHALL edit a basket line by opening its product page with
`?line=<order line id>`, prefilled from `selections` and quantity. Saving
adjusts quantity when configuration is unchanged; otherwise it adds the new
configuration then removes the old line (Vendure cannot change custom fields in
place), so a refused add leaves the old line intact.

After a successful add from a fresh page the configurator resets to a fresh
item (default options, quantity 1) and `?line=` / `?syncFrom=` drop from the
URL. When already editing a line (opened via `?line=`), saving keeps the page as
the placed line's edit page: quantity and URL follow the placed line and the
button reads `Kosár frissítése` again.

- **Scenario: Fresh configurator after adding**
  - WHEN a buyer adds a line from a product page not editing a line
  - THEN the configurator resets to a fresh item, the URL carries no `?line=`,
    and the button reads `Kosárba` — a second line requires a new configuration
- **Scenario: Edit mode survives saving**
  - WHEN a buyer opens a `?line=` deep link and saves an update
  - THEN the page stays that line's edit page: button reads `Kosár frissítése`,
    URL carries the placed line's id, and the page warns before leaving with
    unsaved changes

### Shared live basket

The system SHALL expose a single live basket view shared by every order UI on
the page (product configurators, nav basket, checkout form), reflecting the
active order and updating immediately on any change. Changes in another browser
tab MUST be picked up.

- **Scenario: Cross-island update**
  - WHEN a buyer adds a product on a product page
  - THEN the nav basket count and any other order UI update without a reload
- **Scenario: Cross-tab update**
  - WHEN the basket changes in another browser tab
  - THEN order UIs in this tab update to reflect it

### Navigation basket

The system SHALL show a basket indicator in the site header on all pages except
checkout, displaying total basket units and linking to checkout.

- **Scenario: Header count**
  - WHEN the basket contains units
  - THEN the header shows a basket link with that total count
- **Scenario: On the checkout page**
  - WHEN a visitor is on the checkout page
  - THEN the header does not show the basket indicator
