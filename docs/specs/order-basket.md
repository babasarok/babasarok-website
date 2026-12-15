# Order basket

Holds the buyer's in-progress order as the Vendure active order (product
lines with quantities, field values, and material selections), so selections
survive page reloads and revisits and every amount comes from the server
([ADR 0013](../adr/0013-checkout-on-the-native-vendure-order-flow.md)).

## Requirements

### Basket lines

The system SHALL represent the basket as the Vendure active order of a guest
session, each line referencing the product's one native variant (ADR 0016)
and carrying the order-line
custom fields `selections` (the buyer's field values, including the
`material` picks and their colours, as JSON) and `lengthCm` (length-priced
products). Lines are changed with `addItemToOrder`, `adjustOrderLine` and
`removeOrderLine`; the line's price is the server pricing strategy's unit
price, and the order exposes each line's `unitPriceWithTax`, the order totals
and `currencyCode` (nothing in the API is currency-specific). A line on a
ready-made product's variant (a product without a definition, product-catalog
spec) carries `selections: "{}"` and is priced from the variant itself; it is
valid while the product is enabled and the variant's saleable stock covers the
line's quantity. A ready-made product with option groups adds the variant the
buyer picked, so its lines differ by variant; the basket lists such a line's
options as "group: option" rows, the way a configurator line lists its
configuration. Editing the line to another variant replaces it (a new line
for the new variant, the old one removed), as changing a configurator line's
selections does.

- **Scenario: Picking a ready-made option**
  - WHEN a buyer picks "L" on a ready-made product with sizes and adds it
  - THEN the order holds a line for the L variant at the L variant's price,
    shown with a "Méret: L" row

- **Scenario: Adding a product**
  - WHEN a buyer configures a product (quantity, options, materials) and adds
    it to the order
  - THEN the order holds a line for the product's variant carrying exactly
    those `selections`, priced by the server
- **Scenario: Adding a duplicate line**
  - WHEN a buyer adds a line identical to an existing one (same product,
    `selections` and `lengthCm`)
  - THEN the quantities merge into a single line rather than creating a
    duplicate
- **Scenario: Removing a line**
  - WHEN a buyer removes a product from the order
  - THEN the order no longer holds a line for that selection
- **Scenario: Set discount**
  - WHEN the lines form a discounted product set (product-sets spec)
  - THEN the set promotion applies on the active order and shows in the
    lines' discounts and the order totals

### Discount codes

A discount code is a native Vendure promotion with a coupon code, created by
the owner on the stock Promotions page in the storefront's channel (the
owner's one-time codes: usage limit 1, an end date, the stock "order
percentage" action). The system SHALL let the buyer apply a code to the
active order (`applyCouponCode`, case-insensitive) and remove it
(`removeCouponCode`) from the editable order summary, and SHALL refuse an
unknown, expired or used-up code with a message naming which. The
percentage is taken from the subtotal after the set discounts and never
from the delivery price; it stacks with the set discounts. The order
summary lists the subtotal before non-set discounts, one row per applied
non-set promotion (labeled `"Kedvezmény (<KÓD>)"` for coupon codes or the
promotion's name for automatic promotions) with its amount, the delivery (with
original shipping struck through and the shipping promotion's name when free or
partially discounted) and the total. When an applied coupon code currently
yields 0 discount because its conditions are not yet met, the coupon field notes
that under the code chip. Mini-basket and editable checkout summary render
progress nudges for unmet conditional catalog promotions (order-amount
thresholds, multi-buy quantities, Buy X Get Y, and unlocked cross-sell offers).
Basket and checkout line cards show the original line price struck through next
to the discounted line price whenever a line-level promotion reduces it. A
one-use code counts as used once its order is placed
(an order waiting for payment included), so a second basket cannot apply it.

- **Scenario: Applying a code**
  - WHEN the buyer applies a valid 10% code to a basket
  - THEN the order total drops by 10% of the subtotal after set discounts
    and the summary shows the code's discount row
- **Scenario: Refused code**
  - WHEN the buyer applies an unknown, expired or already used code
  - THEN nothing changes and the summary names the reason
- **Scenario: One use**
  - WHEN an order carrying a one-use code has been placed
  - THEN applying the same code to another basket is refused as used

### Shop-API line validation

The system SHALL refuse, with a Hungarian buyer-facing message naming the
product, an order line whose `selections` the product's own fields cannot
accept. Refused: an unknown field id; a record whose kind does not fit its
field (input → `input`, choice → `option`/`custom`, toggle → `option`,
material → `material`, embroidery → `embroidery`); a choice option or toggle
value the field does not offer; a `custom` value on a choice without
`customValue`, or any custom/input/embroidery value breaking the field's
pattern; a material the colour list of which does not contain a picked colour,
or that repeats a colour; input, custom or embroidery text over 200
characters; material picks (an unpicked material field counting as its first
listed material) that complete one of the product's forbidden material
combinations. `lengthCm` is a whole number from 1 to 10,000 (100 m); Vendure
refuses values outside it. The refusal reaches the site as an `OrderInterceptorError`
whose `interceptorError` field carries the Hungarian message (its generic `message`
does not).

- **Scenario: Foreign colour**
  - WHEN a line picks a colour the referenced material does not offer
  - THEN adding or adjusting the line is refused

### Basket persistence

The system SHALL keep the basket server-side as the active order, identified
by the bearer session token the shop API returns (`vendure-auth-token`
response header). The site SHALL store one token per storefront in browser
localStorage under storefront-specific versioned keys; switching storefronts
shows that storefront's active order rather than moving or clearing the other
basket. Selections and quantities are never persisted client-side, and contact
details are never kept in the browser (they live on the active order, see the
order-submission spec). The only other stored value is, per storefront and
order line in sessionStorage, the unit price the product page showed when the
line was added (used solely for the price-change notice). Client baskets from
before the cutover are dropped (the old key is removed once), not migrated.

- **Scenario: Reload restores the basket**
  - WHEN a buyer with a stored session token returns to the site
  - THEN `activeOrder` returns their order and the lines are shown
- **Scenario: Stale or corrupt token**
  - WHEN the stored token is rejected or its order is no longer active
  - THEN it is discarded and the basket starts empty
- **Scenario: Storage unavailable**
  - WHEN localStorage is unavailable (e.g. blocked by the browser)
  - THEN the basket still works in-session without persisting and without
    erroring
- **Scenario: Switching storefronts**
  - WHEN a buyer switches to another storefront and later switches back
  - THEN each storefront restores its own active order and shown-price
    snapshots without exposing the other storefront's basket

### Stale lines

The system SHALL expose on every shop-API `OrderLine` an `invalidReason`, a
refusal (a `code` plus the values that explain it, the shared `Refusal`
schema; null when the line is fine): `VARIANT_UNAVAILABLE` when the product's
variant is disabled or deleted, `OUT_OF_STOCK` when the variant's saleable
stock no longer covers the line's quantity (ready-made products), otherwise
the code of whatever no longer fits
the product definition or cannot be priced (for example `VALUE_NOT_OFFERED`,
`SELECTION_INVALID` with a nested reason, `LENGTH_MISSING`). The site words
every code from its locale files in the page's language. A line keeps the price it
had when it was added or last adjusted; the site compares `unitPriceWithTax`
with the price its page showed. Placing an order with an invalid line is
refused (order-submission spec); at the checkout transition the stock check
additionally runs under a row lock together with the stock allocation, so two
simultaneous checkouts cannot both take the last unit — the native check's own
translated message may surface there instead of the coded refusal.

- **Scenario: Option withdrawn after adding**
  - WHEN the owner removes an option a basket line selected
  - THEN the line's `invalidReason` is a refusal naming the field and the
    withdrawn value, and removing or re-adjusting the line clears it
- **Scenario: Ready-made unit taken by another order**
  - WHEN the single unit of a ready-made product is taken by a placed order
    while a basket still holds a line for it
  - THEN the line's `invalidReason` is `OUT_OF_STOCK` naming the product, and
    checkout is blocked until the line is removed
- **Scenario: A placed order's own unit**
  - WHEN a placed order awaiting its Barion payment holds the last unit of a
    ready-made product
  - THEN its own line has no `OUT_OF_STOCK` — the unit is allocated to that
    order, not taken from it
- **Scenario: Option withdrawn after adding**
  - WHEN the owner removes an option a basket line selected
  - THEN the line's `invalidReason` is a refusal naming the field and the
    withdrawn value, and removing or re-adjusting the line clears it
- **Scenario: Price changed on a stale page**
  - WHEN a line is added from a page showing an older price
  - THEN the line carries the server price and the site shows the
    difference (on the product page right after adding, and on the checkout
    line) instead of silently accepting it
- **Scenario: Invalid line at checkout**
  - WHEN a line has an `invalidReason`
  - THEN the checkout marks it with the message, it can be edited (the edit
    page re-opens it from its `selections`) or removed, and placing the order
    is blocked until it is resolved
- **Scenario: Refused add**
  - WHEN the shop API refuses an add (stale page, withdrawn option)
  - THEN the product page shows the server's Hungarian reason and offers to
    reload the page

### Editing a line

The system SHALL edit a basket line by opening its product page with
`?line=<order line id>`, prefilled from the line's `selections` and quantity.
Saving adjusts the quantity when the configuration is unchanged; otherwise it
adds the new configuration and then removes the old line (Vendure cannot change
a line's custom fields in place), so a refused add leaves the old line intact.

After a successful add from a fresh page the configurator resets to a fresh
item (default options, quantity 1) and the `?line=` / `?syncFrom=` params are
dropped from the URL, so the page is a fresh add page rather than the edit
page of the line just placed. When the page is already editing a line (opened
via the `?line=` deep link), saving keeps the page as the edit page of the
placed line: quantity and URL follow the placed line and the button reads
`Kosár frissítése` again.

- **Scenario: Fresh configurator after adding**
  - WHEN a buyer adds a line to the basket from a product page that is not
    editing a line
  - THEN the configurator resets to a fresh item, the URL carries no `?line=`,
    and the button reads `Kosárba` again — a second line requires a new
    configuration
- **Scenario: Edit mode survives saving**
  - WHEN a buyer opens a line's `?line=` deep link and saves an update
  - THEN the page stays the edit page of the placed line: the button reads
    `Kosár frissítése`, the URL carries the placed line's id, and the page
    warns before leaving with unsaved changes

### Shared live basket

The system SHALL expose a single live basket view shared by every order UI on
the page (product configurators, nav basket, checkout form), reflecting the
active order and updating immediately when any of them changes it.
Changes made in another browser tab MUST be picked up.

- **Scenario: Cross-island update**
  - WHEN a buyer adds a product on a product page
  - THEN the nav basket count and any other order UI on the page update
    without a reload
- **Scenario: Cross-tab update**
  - WHEN the basket changes in a different browser tab
  - THEN the order UIs in this tab update to reflect the change

### Navigation basket

The system SHALL show a basket indicator in the site header on all pages
except the checkout page, displaying the total number of basket units and
linking to the checkout page.

- **Scenario: Header count**
  - WHEN the basket contains units
  - THEN the header shows a basket link with that total count
- **Scenario: On the checkout page**
  - WHEN a visitor is on the checkout page
  - THEN the header does not show the basket indicator
