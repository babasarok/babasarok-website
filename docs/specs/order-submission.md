# Order submission

Lets buyers place an order request for configured products: the checkout page
collects contact and delivery details for the basket (the Vendure active
order, see the order-basket spec) and places the order through the shop API's
native order mutations ([ADR 0013](../adr/0013-checkout-on-the-native-vendure-order-flow.md)).
The backend stores it as a Vendure order and emails the buyer and the shop
owner.

## Requirements

### Order form

The system SHALL provide the order form on a dedicated checkout page
(`/checkout`) as a multi-step wizard: **Kapcsolat** (contact), **Szállítás**
(delivery), **Számlázás** (billing), **Fizetés** (payment) and **Áttekintés**
(review). On mobile a **Kosár** (basket) step showing the order summary comes
first; desktop has no such step because its summary column shows the basket
beside every step. The
step list is data rendered as a progress strip (completed ✓ / active /
upcoming), and the active step's form is the only editable one. The step index
is synced to the URL hash: browser back returns to the previous step, a
refresh lands on the saved step, and the saved step is derived from what the
active order already has when the hash is absent or ahead of the data (an
order without saved contact details opens on the layout's first step). A hash
naming a step the layout lacks opens the next step it has. Moving to a step
moves keyboard focus to its heading.

The wizard SHALL offer exactly one submit affordance per layout: the
Áttekintés step carries the terms checkbox and the CTA; the order-summary
panel shows no submit button. The order summary (basket lines, set discounts,
totals) is a sticky column beside the steps on desktop. On mobile the summary
is the Kosár step and is repeated on Áttekintés, and a sticky bottom bar
always shows the step's back and forward actions (forward submits on
Áttekintés). On desktop each completed step collapses to a
one-line summary with a `Módosítás` link that reopens it, and a flow
transitions between its full and summary state; on Áttekintés the summaries
give way to the review's labelled details of every step, each with its own
`Módosítás`, followed by the total, the message, what happens after
submitting, and the terms. On mobile only the active flow's full card renders
and the context comes from the progress strip plus browser back/forward
through the URL hash. A step's forward action is unavailable while its save is
in flight, and a failed step check focuses the first invalid field. Basket
lines in the summary are display-only (`N db`): quantity and configuration
changes happen only through the `Szerkesztés` deep link into the product-page
configurator (`?line=`, which supports quantity); removal stays in the
checkout. Sets render as chips, not brackets: one chip row per set with the
instance count and the clamped discount from the order's own computed data
(`Order.setDiscounts` / `OrderLine.setState`), hovering/focusing a chip rings
the member cards, and an incomplete set renders its chip muted (`még nem
teljes`) without a discount while its line keeps the action chip. Every
amount is read from the Vendure order. The contact page SHALL NOT host the
order form; it keeps the contact information and links to the checkout page.

- **Scenario: Refresh mid-checkout**
  - WHEN a buyer who reached the Szállítás step reloads the page
  - THEN the wizard opens on the Szállítás step, its fields pre-filled from
    the active order, and completed steps collapsed to their summaries
- **Scenario: Browser back**
  - WHEN the buyer presses browser back on the Számlázás step
  - THEN the wizard returns to the Szállítás step with saved values, not off
    the checkout page
- **Scenario: Quantity edit**
  - WHEN the buyer wants a second piece of a line
  - THEN the line offers `Szerkesztés` into the product-page configurator
    with the line pre-loaded; checkout shows the updated quantity and price
    when they return
- **Scenario: Delivery method selection**
  - WHEN a buyer opens the checkout
  - THEN the offered delivery methods are the order's `eligibleShippingMethods`
    with their prices, and the structured address section is required when
    the selected method's `customFields.requiresAddress` is true
- **Scenario: Contact page without form**
  - WHEN a visitor opens the contact page
  - THEN they see the contact information and a link to the checkout page,
    but no order form

### Delivery methods

The system SHALL offer delivery as native Vendure shipping methods, seeded at
backend start if missing (looked up by code, deleted rows included, never
overwritten):

| Code               | Name (hu)                                         | Price (Ft, gross) | `requiresAddress` | `requiresPickupPoint` | `deposit` | Estimated delivery (business days) |
| ------------------ | ------------------------------------------------- | ----------------- | ----------------- | --------------------- | --------- | ---------------------------------- |
| `gls-elore-utalas` | GLS házhozszállítás                               | 2 500             | true              | false                 | 0         | 1–2                                |
| `gls-utanvet`      | GLS házhozszállítás utánvéttel (előleg szükséges) | 3 500             | true              | false                 | 6 000     | 1–2                                |
| `szemelyes`        | Személyes átvétel Telkibányán                     | 0                 | false             | false                 | 0         | —                                  |
| `gls-csomagpont`   | GLS CsomagPont / CsomagAutomata                   | 2 500             | false             | true                  | 0         | 1–2                                |
| `posta`            | Magyar Posta házhozszállítás                      | 10 000            | true              | false                 | 0         | 3–7                                |

The EUR storefront channel's `gls-sk-home` method is seeded with `1–2`
estimated business days. The `estimatedDeliveryDaysMin` and
`estimatedDeliveryDaysMax` custom fields are nullable integers editable in the
dashboard; when unset (such as personal pickup), no delivery time is shown on
the checkout option card.

The `posta` method is the legally required dummy with no fulfillment of its
own — the [magyar-posta spec](magyar-posta.md) covers its behavior.

The `deposit` column is the variant's payment arrangement ([ADR
0021](../adr/0021-barion-payment-integration.md) §1, the
[order-lifecycle spec](order-lifecycle.md)): 0 = full prepay, > 0 = the
deposit collected at placement, the remainder at handover — read by the
checkout, the Barion gateway request, the GLS label and the invoice builder
from the variant itself, never hardcoded per consumer. Existing method rows
carry the value from the `shipping-method-deposit` migration (the owner's
dashboard edits keep it afterwards; the seed fills only freshly created
rows).

Free shipping is configured by the owner in the dashboard as a native Vendure
promotion (`minimum_order_amount` with `taxInclusive: true` and the
`free_shipping` action) rather than seeded at backend start. When such a
promotion is enabled, the delivery of an order whose subtotal with tax — after
line, set and coupon discounts — reaches its threshold is charged at 0 and its
shipping line keeps the method's price as the list price.

- **Scenario: Free delivery above a threshold**
  - WHEN the basket's discounted subtotal with tax reaches 60 000 and a
    charged delivery method is selected
  - THEN the order's shipping total is 0 and the order total equals the
    discounted subtotal
- **Scenario: Below the threshold**
  - WHEN the discounted subtotal is under 60 000
  - THEN the method is charged at its own price
- **Scenario: A coupon takes the order below the threshold**
  - WHEN the subtotal is at least 60 000 before a coupon and under it after
  - THEN the method is charged at its own price

### Order validation

The system SHALL refuse the transition `AddingItems → ArrangingPayment` of an
order with a message in the request language unless: it has at least one
line, none of which has an `invalidReason`; it has a customer
(`setCustomerForOrder`); a shipping method is selected; the `termsAccepted`
custom field is true (given for every order, never persisted across visits);
when the selected method `requiresAddress`, the shipping address has a
non-empty street (`streetLine1`), house number (`streetLine2`), postcode
(`postalCode`) and city (the refusal names the missing address parts); and,
when the selected method `requiresPickupPoint`, a chosen pickup point
(`pickupPoint`) is recorded (otherwise the refusal names `PICKUP_POINT`). Orders
created by the legacy mutation are exempt (they carry `deliveryMethodName`).
Line validation on add/adjust is the order-basket spec's shop-API line
validation.

- **Scenario: Incomplete order**
  - WHEN the buyer tries to place an order missing contact, delivery method,
    required address parts or terms acceptance
  - THEN the transition is refused with a message naming what is missing
- **Scenario: Invalid line**
  - WHEN a line has an `invalidReason`
  - THEN placing the order is refused until the line is adjusted or removed

### Checkout details follow the active order

The active order is the checkout's only state. The form SHALL stay
uneditable until the active order and its eligible shipping methods have
loaded, then show each field's value from the order. While a basket is in
progress the checkout SHALL save each step onto the active order through the
same native mutations the submission uses (`setCustomerForOrder` only when
name and email are valid, `setOrderShippingAddress` with the structured
fields, `setOrderBillingAddress` / `unsetOrderBillingAddress`,
`setOrderCustomFields` with `message`,
`setOrderShippingMethod` on selection) whenever a field's value is committed
(the native `change` event, which browsers also fire for autofill) and on the
step's `Tovább`. A save sends the values the inputs currently hold — read
from the form itself, so autofill and password managers that change values
without events are saved too — and its response replaces the shown order.
Saves run one at a time. A failed save SHALL NOT block typing or submitting;
submission re-reads every step's inputs and sends every field. Contact
details are never stored in the browser, and the ÁSZF acceptance is never
saved or pre-filled. A new basket after a placed order starts empty. A step's
validation covers only that step's fields; the server-side validation is
unchanged and remains authoritative.

- **Scenario: Returning to an unfinished basket**
  - WHEN a buyer fills in the details, then reloads, opens another tab or
    returns on a later visit
  - THEN name, email, phone, the addresses, the
    message and the delivery method are pre-filled from the active order and
    the ÁSZF box is unchecked
- **Scenario: Autofill**
  - WHEN the browser autofills a step's fields
  - THEN the filled values are saved onto the active order like typed ones
- **Scenario: Next basket after an order**
  - WHEN the buyer places an order and starts a new basket
  - THEN the checkout form is empty
- **Scenario: Save refused**
  - WHEN the server refuses a save (e.g. the email belongs to a registered account)
  - THEN typing and submitting continue unaffected

### Structured delivery address

The delivery address SHALL be structured: `Utca` and `Házszám` on one row,
`Irányítószám` and `Város` on one row, and an `Ország` dropdown, with labels
above the inputs that wrap, never truncate. The house number is its own field
everywhere — it is stored in the address's native `streetLine2` column
(carrier labels need it separately; it is never typed into the street field).
The address section is visible only when the selected method
`requiresAddress` — or, while no delivery method is eligible at all, when the
eligible methods have loaded: a storefront whose delivery is address-gated
(the EUR one) would otherwise dead-end on an empty method list. Switching to
`Személyes átvétel` hides it while a saved
address is kept but not required, and switching back to an address method
shows it pre-filled. The delivery address also carries the recipient for the
carrier label in its native columns: `fullName` (the customer's name, surname
first) and `phoneNumber` (the customer's phone, for the carrier's SMS).
Changing the country saves the address and re-fetches
`eligibleShippingMethods`; a selected method that is no longer eligible shows
as unselected and the wizard stays on the step until one is chosen.

- **Scenario: Method switched to pickup**
  - WHEN the buyer selects `Személyes átvétel` after entering an address
  - THEN the address section hides, the address stays saved, and Áttekintés
    remains reachable without re-entering it

### Billing address

The Számlázás step SHALL collect the order's billing address with the same
structured field shape as the delivery address plus a required `Név`
(the address's native `fullName`) — it is not a company form. For delivery
methods that require an address, a toggle `Azonos a szállítási címmel`
(default on, and on whenever the order has no billing address) keeps the
billing address off the order (`unsetOrderBillingAddress`); turning it off
reveals the billing fields, which then must be complete. For delivery methods
without a delivery address (`Személyes átvétel`, `GLS CsomagPont`) there is no
toggle: the billing address is mandatory, because it is the buyer's only
address. The step says why with a note worded by the method kind: personal
pickup keeps the "személyes átvétel" wording, a parcel-point method says the
address is needed for the invoice despite the csomagponti kézbesítés. No
billing field is copied from the delivery address. No company or tax data is
collected: we do not sell to businesses, and the backend's `taxNumber` order
field and native `company` address column stay supported without the site
ever setting them. The invoice buyer is therefore always
`billingAddress ?? shippingAddress`.

### Payment method

The Fizetés step SHALL offer exactly the payment methods the order is
eligible for ([ADR 0021](../adr/0021-barion-payment-integration.md) §2), for
every delivery variant: the methods assigned to the order's channel, kept by
the methods' eligibility checkers ([ADR 0022
decision 10](../adr/0022-channel-per-market-rollout.md)) — today the HU
channel assigns Barion and bank transfer, the EUR channel Barion alone, so a
EUR order's step offers Barion only and the pending-order switch to bank
transfer (below and on the confirmation page) is likewise unavailable to it:

- **Online fizetés (Barion)** — after the order is placed, the site calls
  `createBarionPaymentIntent` and redirects the browser to the returned
  `gatewayUrl` (a full-page redirect; the gateway must never sit in an
  iframe). No success panel precedes the redirect. The submit re-reads the
  payment step's form like every step's inputs and saves the choice onto
  the order (`paymentChoice`).
- **Átutalás** — the order parks in `ArrangingPayment`, and the saved
  choice fires the unpaid díjbekérő at placement (the demand instrument
  rides the placement — the
  [order-lifecycle spec](order-lifecycle.md)), whose email Számlázz.hu
  delivers to the buyer; the site shows the success panel, which tells the
  buyer the díjbekérő arrives by email and is paid by transfer with the
  díjbekérő's number as the reference (the conversion tracking above fires at
  placement, per [ADR 0021](../adr/0021-barion-payment-integration.md) §8 /
  issue #135). On a deferred variant the option's note names the deposit
  as the díjbekérő's amount.

The server refuses `paymentChoice: "bank-transfer"` at the
`AddingItems → ArrangingPayment` transition when the order's channel has no
enabled bank-transfer assignment, or the transfer pipeline cannot settle the
order's currency (HUF only until the Számlázz.hu pipeline reads cents). In
the EUR storefront, this refusal is `Bank transfer settles HUF orders only —
the EUR storefront pays by Barion.` It runs before placement and before the
díjbekérő demand event, so hiding the choice in the site is not the only
enforcement.

The payment choice applies to the delivery variant's arrangement ([ADR
0021](../adr/0021-barion-payment-integration.md) §1, the
[order-lifecycle spec](order-lifecycle.md)): a full-prepay variant charges
the full total, a deferred one (`deposit` > 0) charges the deposit alone.
The step SHALL show the deposit disclosure when the selected variant is
deferred — the deposit and the remainder come from the arrangement data
(never hardcoded) — and the review step's payment section carries the same
disclosure.

- **Scenario: Deposit disclosed**
  - WHEN the buyer selects a deferred delivery variant and reaches the
    Fizetés step
  - THEN both payment methods stay available and the step discloses the
    deposit paid now and the remainder collected at handover, from the
    variant's arrangement data

**The basket is cleared only when the order is truly on our end:** at
placement for átutalás (the díjbekérő obligation starts), and on a
**confirmed** Barion payment for the gateway path — never on the redirect
itself. Vendure evicts the session's active-order pointer when it comes to
rest on a placed order, so after placement the server-side basket is empty;
the unpaid Barion order stays in view through `barionPendingOrder` (below).

A refused payment intent (e.g. the coded refusal `BARION_INTENT_FAILED` or
`BARION_ORDER_STATE`) SHALL redirect the buyer to the payment confirmation
page (`?orderCode=<order code>`, no payment id) — the placed order is
inactive, so re-submitting the wizard cannot retry, and the confirmation
page owns the retry (the wizard's local basket view is not finished; the
success panel does not appear).

- **Scenario: Barion chosen**
  - WHEN the buyer picks Barion and submits
  - THEN the order is placed by the unchanged submission sequence, the site
    requests the payment intent and the browser is redirected to the Barion
    gateway without an intervening success panel, the basket staying intact
  - AND for a deferred variant the gateway payment charges the variant's
    deposit alone, shown as a single bare deposit line
    (the order-lifecycle spec)
- **Scenario: Barion intent refused**
  - WHEN `createBarionPaymentIntent` returns a coded refusal
  - THEN the browser is redirected to the payment confirmation page with the
    order code, which renders the declined view with the retry button (the
    retry refuses again while the underlying cause persists)
- **Scenario: Bank transfer chosen**
  - WHEN the buyer picks átutalás and submits
  - THEN the order is placed, the basket is cleared, and the success panel
    names the díjbekérő email and shows the transfer details (below)
- **Scenario: Bank transfer choice the order cannot use**
  - WHEN the shop API submits `paymentChoice: "bank-transfer"` for an order
    whose channel has no enabled bank-transfer assignment, or whose currency
    bank transfer cannot settle
  - THEN placement is refused with `Bank transfer settles HUF orders only —
the EUR storefront pays by Barion.` and no díjbekérő demand fires

### Payment confirmation page

The system SHALL provide the payment confirmation page at
`/payment/confirmation` (unprefixed — the English default; `/hu/payment/confirmation`
in Hungarian, ADR 0024), the
`RedirectUrl` the buyer lands on straight from the Barion gateway, the
target of the confirmation email's payment link and the failure/retry hub
for Barion payments. It reads `orderCode` (required), `paymentId`
(optional — the wizard's failure redirect omits it) and `token` (optional —
the emailed link's) from the query string (zod-validated; a query without an
order code renders the declined view) and polls
`barionPaymentStatus(orderCode, token)` every ~3 seconds through the site's
shop-API transport (the POSKey never reaches the client). The page SHALL
render by the polled status only, never by the redirect's parameters:
**Processing** is the default on arrival (spinner copy, confirmation may
take a moment; polling continues) — except for a page reached from the
emailed link (a token and no `paymentId`): there a `Processing` attempt
renders the Failed view's actions at once, because a buyer coming back from
the email abandoned the gateway (the attempt stays `Processing` until
Barion's window expires), while the gateway's own return keeps waiting for
the callback. **Succeeded** shows the confirmed order
code and what happens next (the számla — the előlegszámla for a deposit —
arrives by email), **Switched** shows the bank-transfer outcome (the
díjbekérő arrives by email) with the transfer details,
**Failed**/`Expired` shows decline copy with a retry button —
`createBarionPaymentIntent(orderCode, token)` again, with a redirect to the
gateway on success — a switch-to-transfer button
(`switchPendingOrderToBankTransfer(orderCode, token)`, then the Switched
view), offered only when the polled status says the order may pay by
transfer (the order channel's enabled assignment plus the transfer pipeline's
currency capability — ADR 0022 decision 10; unknown until the first
authorized poll answers) — and the server refuses the switch
itself for an order bank transfer cannot settle, enforced on both the
session-authorized and the emailed link's
token path — and a plain link back to
`/checkout`. Both actions are authorized by
the session (the session that placed the order — recorded on the order at
placement, so a start the gateway refused can still be retried — this
session's intent row, the order's registered buyer, or the session's
not-yet-evicted placement pointer) or by the emailed link's
token, from any device; anyone else is refused (`BARION_ORDER_STATE`), and
the bare order code opens nothing (it is printed on the GLS label). The rendered basket is cleared on a success or a
switch only when it is this order (on another device it is an unrelated
basket). Polling stops after ~5 minutes and the page stays on the
Processing copy with a hint to check the confirmation email or contact the
shop. The basket after a failed payment renders the placed order read-only
(it cannot be modified in `ArrangingPayment`): the retry happens on this
page, not in the wizard.

**The confirmation email's payment link:** a Barion order's confirmation
email links this page with the order's token — the order code signed with
the server secret (`TOKEN_SECRET`, a purpose prefix keeps it apart from the
session cookies), recomputed to verify, nothing stored — in the email's
language, under the site's primary origin. It is the buyer's way back after
an abandoned or failed payment from any device; a bank-transfer order's
email carries no link (the díjbekérő is its demand).

- **Scenario: The caller's unpaid Barion order as the basket**
  - WHEN the site loads with no active order but the caller's session (or
    buyer record) started an intent whose order is placed, unpaid and in
    `ArrangingPayment`
  - THEN the basket renders that order's lines read-only with a
    fizetés-folytatása link to its confirmation page, and stops rendering it
    once the payment settles
- **Scenario: The pending order in the checkout**
  - WHEN the buyer opens the checkout while the rendered order is the
    pending one (the delivery methods list is empty for a session without an
    active order, so the earlier steps are unreachable anyway)
  - THEN the wizard shows only the Fizetés step: Barion restarts the gateway
    payment from the placed order, Átutalás closes the Barion track on the
    server (`switchPendingOrderToBankTransfer` — the intent rows end as
    `Switched`, an owner order note records the choice, and new Barion
    intents are refused; the switch is refused server-side unless the
    order's channel has the enabled bank-transfer assignment and the
    transfer pipeline can settle the currency — ADR 0022 decision 10) and
    shows the placed order's code, the steps before
    the payment are not offered, and the summary column renders the lines
    read-only — no edit or remove, no review hint
  - AND the step's menu quotes the placed order's own channel: a session
    browsing another storefront while its order is pending still sees what
    that order's channel offers

- **Scenario: Payment confirmed while the buyer waits**
  - WHEN the polled status turns `Succeeded`
  - THEN the page stops polling and shows the order code with the
    what-happens-next copy
- **Scenario: Payment failed or expired, buyer retries**
  - WHEN the polled status turns `Failed` or `Expired` and the buyer presses
    the retry button
  - THEN the site starts a new payment intent for the same order (a new
    gateway payment, the previous attempt id retired) and redirects to the
    gateway; the basket stays intact until a retry is confirmed
- **Scenario: Retry from a foreign session**
  - WHEN the retry button is pressed in a session that did not place the
    order, without the emailed link's token
  - THEN the intent is refused (`BARION_ORDER_STATE`) and the declined view
    persists
- **Scenario: The emailed link from another device**
  - WHEN the buyer opens the confirmation email's payment link on another
    device after an abandoned or failed payment
  - THEN the page shows the order's payment status, and the retry and the
    switch to bank transfer both work (the switch shows the díjbekérő
    outcome)
- **Scenario: Polling exhausts the budget**
  - WHEN the status stays `Processing` for ~5 minutes
  - THEN the page stops polling, keeps the Processing copy and adds the hint
    to check the email or contact the shop

### Bank transfer details

The system SHALL give a bank-transfer buyer everything needed to pay without
opening the díjbekérő (the Számlázz.hu email that carries it only links it).
The owner enters her account on the channel (beneficiary, account number,
IBAN, SWIFT/BIC — `plugins/bank-transfer`); until the beneficiary and the
account number are both entered, no transfer details are shown or sent. The
instructions are built in one place on the server: the amount still to pay
(the arrangement's payable — the deposit, or the full total — less the
order's live payments), the reference (the díjbekérő's number once issued —
AutoKassza's strongest pairing key, `docs/szamlazz-api.md` §6.4; null before
it exists), and the deadline (8 days, counted from the
díjbekérő's issue, or from now before it is issued). Hungarian surfaces
show the domestic account; English ones add the IBAN and SWIFT for buyers
paying from abroad. They appear in:

- the confirmation email of an order placed with Átutalás (an "Utalási
  adatok" table);
- a separate "Utalási adatok a rendelésedhez" email after a switch to
  transfer, since that order's confirmation carried the Barion wording —
  both emails wait bounded for the díjbekérő's issue and carry its number
  as the reference; the fallback wording (take the number from the
  Számlázz.hu email) renders only when the wait runs out;
- the wizard's success panel and the confirmation page's Switched view,
  through `bankTransferInstructions(orderCode, token)` — authorized like the
  payment page's actions (the placing session, its buyer, the emailed link's
  holder); anyone else, an order already paid or out of `ArrangingPayment`
  gets null. Both panels re-read the instructions (a bounded 15-second poll —
  the buyer is waiting on the page; the emails take the longer server-side
  wait) until the díjbekérő's number arrives, since the díjbekérő issues
  seconds after the panel first loads. The reference row is always present:
  its value waits with a loading marker, becomes the number once issued, and
  switches to the "you will get it by email" wording when the poll runs out.

- **Scenario: A transfer order's confirmation**
  - WHEN an order is placed with Átutalás and the owner's account is entered
  - THEN the confirmation email and the success panel show the beneficiary,
    the account number, the amount (the deposit for a deferred variant), the
    díjbekérő's number as the reference (a loading marker while it has not
    issued, the email wording once the panel's poll runs out) and the deadline
- **Scenario: The switch to transfer**
  - WHEN the buyer switches a pending Barion order to bank transfer
  - THEN a transfer-details email follows, and the Switched view shows the
    same details, on any device holding the emailed link
- **Scenario: No account entered**
  - WHEN the channel's beneficiary or account number is empty
  - THEN no transfer table is shown or sent; the díjbekérő is still issued

### Order submission

The system SHALL place the order with these native shop-API mutations, in
this order, each result checked before the next:

1. `addItemToOrder` / `adjustOrderLine` / `removeOrderLine` while building
   the basket (the basket spec);
2. `setCustomerForOrder` — email, first/last name (surname first), `phoneNumber`;
3. `setOrderShippingAddress` — the structured address (street in
   `streetLine1`, house number in `streetLine2`, postcode, city, the shop's
   `countryCode`, the recipient's `fullName` and `phoneNumber`); required
   only when the method `requiresAddress`;
4. `setOrderShippingMethod` — one of `eligibleShippingMethods`;
5. `setOrderBillingAddress` — the billing step's own address with its
   `fullName`, or `unsetOrderBillingAddress` when the toggle
   keeps the billing address off the order (the billing section above);
6. `setOrderCustomFields` — `message`, `termsAccepted` and the payment
   step's choice (`paymentChoice`);
7. `transitionOrderToState("ArrangingPayment")` — the order is placed; the
   buyer's payment-method choice (the section below) then decides what
   happens next, without changing this sequence.

Prices, set discounts, delivery and the total are the order's own
(price authority: the server pricing strategy and promotions, ADR 0002).

On the AddingItems → ArrangingPayment transition the backend SHALL email the
buyer a confirmation (subject: `Köszönjük a rendelésed: <rendelésszám>`) and
the shop owner a notification (subject: `Új rendelés: <rendelésszám>`),
both carrying the per-product details, the discount summary and the
order code. Email delivery goes through Cloudflare
Email Sending (REST); previews/dev run file transport and physically cannot
email a buyer. The confirmation is written in the order's language; the
notification is always Hungarian (subject, labels, product, material and
delivery names), whatever language the buyer ordered in.

The confirmation's payment paragraph follows the saved payment choice and
the arrangement: Barion — the card payment on Barion's page, then the
számla (deposit: the előlegszámla) by email, plus the payment link (the
payment confirmation section); Átutalás — the díjbekérő (deposit: for the
deposit) by email, paid by transfer with the díjbekérő's number as the
reference,
then the számla (deposit: the előlegszámla); a deposit adds the remainder
collected by the courier. An order placed without a saved choice keeps a
neutral wording naming both methods.

The per-product description is built server-side from each order line's
`selections` and the product's canonical definition: visible fields only,
indented by dependency depth, choice labels and material/thread-colour labels
in the order's language (`hu` fallback), toggles as Igen/Nem, a custom choice
value as `Egyedi: <value>`; the line title is the product's name and a
length-priced line shows its length. Each product is a heading (number,
title, quantity) over a label: value list, with no option prices or
subtotals, in the buyer confirmation and the owner notification alike.
Ready-made lines (no definition) carry no configuration rows — a ready-made
product with option groups lists the ordered variant's options instead
("group: option", in the email's language): they lead the
product list with the list renumbered (both emails), and the owner
notification marks them (`[RAKTÁRI]`) and links each of them to the ordered
variant's dashboard page ("Termék megnyitása") — a line whose variant or
product no longer resolves (soft-deleted on a legacy order) carries no link.
Neither email SHALL promise a
shipping time for ready-made lines: the delivery method the buyer chose
governs shipping or personal pickup, so the emails carry no per-line or
summary stock/shipping copy. Every confirmation names the order's production
time — its longest line's, resolved from the products' dashboard-configurable
production time (configurator default 3 weeks, ready-made 1 week) — worded in
the email's language; production time is not a shipping promise. Delivery SHALL be its own row (method name and its price, or "ingyenes" when a
promotion zeroed a charged price) and the only price in the confirmation is
the order total. The discount summary is generated from the order's
discount adjustments, one line per promotion: a set discount names the
products it covers by the displayed line numbering; a coupon (an order-level
discount) names its promotion and code (`<név> (<KÓD>): −<összeg>`) without a
product list. Both emails SHALL show the delivery address (street and
house number, then postcode and city) when the order has one, and the billing
details: the buyer's own billing address (name, street and house number,
postcode and city) when they gave one, otherwise "same as the delivery
address".

- **Scenario: Successful submission**
  - WHEN a complete order is transitioned to `ArrangingPayment`
  - THEN the buyer sees a confirmation showing the order code, a new empty
    basket starts, both emails are sent with details
    built from the lines' `selections`, and the order is not kept in an
    active state
- **Scenario: Submission failure**
  - WHEN any step is refused or the network request fails
  - THEN the buyer sees a generic error message followed by the failure reason
    (network error, server error with its HTTP status, or the backend's own
    message) and a reference code (the order's native code); the buyer can
    retry and the order stays intact
  - AND an error report of kind `order` carrying the reference code is sent to
    the site's own `/client-errors` endpoint, which logs it to Workers Logs

### Legacy orders

The `submitQuoteOrder` mutation and the quote-order plugin were removed after
the native checkout replaced them (roadmap S5, ADR 0013 decision 8). Orders
placed by the legacy flow are preserved as placed: the legacy-era custom
fields (the delivery method/price/free, order total and set-discount summary
on the order; the line `title`, `detailsJson` and `quoted*` prices) were
archived into one private order note per legacy order and their columns
dropped (`archive-legacy-order-snapshots` migration) — the legacy orders'
variants are 0-priced placeholders, so those notes are the only place that
data existed. `configText`, `selections` and `lengthCm` stay as custom
fields. No code re-resolves or re-prices a placed order line.

The dashboard order-detail table shows each line's product (linked to the
product page) with its configuration (`configText`) — a configurable product
has one variant, its choices live on the line (ADR 0016). `configText` is the
owner's summary and always Hungarian, whatever language the buyer shops in.
The server computes
and stores `configText` in a background write shortly after the line's
transaction commits, never inside the buyer's request, so a read that races
it can still see the field empty. Lines of orders
placed before ADR 0016 keep their per-combination variant, now soft-deleted,
and also show its name.

### Browser error reporting

The system SHALL report uncaught browser errors and unhandled promise
rejections on every page to the site's own `/client-errors` endpoint (kind
`uncaught`), never to the API host, so reports arrive when the API is
unreachable. Reporting SHALL never break the page.

### Conversion tracking

The system SHALL record a Google Ads conversion (a `gtag('event', 'conversion')`
call through the GTM data layer) when the backend accepts the submission,
carrying the order's total (the Vendure order total with tax, in the order's currency) and the same transaction identifier
that was stored with the order. No conversion SHALL be recorded when the
submission fails. The call is only _pushed_ into the data layer
unconditionally; whether it is transmitted depends on the visitor's marketing
consent (see the consent-tracking spec).

- **Scenario: Successful submission**
  - WHEN the backend accepts the order
  - THEN a conversion event is recorded with the order total (HUF) and the
    transaction identifier stored with the order
- **Scenario: Submission failure**
  - WHEN the backend rejects the submission or the network request fails
  - THEN no conversion event is recorded
