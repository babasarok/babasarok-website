# Order submission

Lets buyers order configured products: checkout page collects contact + delivery
details for basket (Vendure active order, see order-basket spec) and places order
through shop API's native order mutations
([ADR 0013](../adr/0013-checkout-on-the-native-vendure-order-flow.md)). Backend
stores it as Vendure order and emails buyer + shop owner.

## Requirements

### Order form

- Dedicated checkout page (`/checkout`) as multi-step wizard: **Kapcsolat**,
  **Szállítás**, **Számlázás**, **Fizetés**, **Áttekintés**.
- Mobile: **Kosár** summary step first; desktop no such step (summary column
  shows basket beside every step).
- Step list = data rendered as progress strip (completed ✓ / active / upcoming);
  only active step's form editable.
- Step index synced to URL hash: browser back returns to previous step; refresh
  lands on saved step; saved step derived from what active order has when hash
  absent or ahead of data (order without contact details opens on layout's first
  step). Hash naming absent step opens next step layout has. Moving to step moves
  keyboard focus to heading.
- Exactly one submit affordance per layout: Áttekintés holds terms checkbox + CTA;
  summary panel has no submit button.
- Summary (basket lines, set discounts, totals) = sticky column beside steps on
  desktop. Mobile: summary is Kosár step, repeated on Áttekintés; sticky bottom
  bar always shows step's back/forward actions (forward submits on Áttekintés).
- Desktop: each completed step collapses to one-line summary with `Módosítás`
  link reopening it; flow transitions between full + summary state; on Áttekintés
  summaries give way to review's labelled details of every step, each with own
  `Módosítás`, followed by total, message, what happens after submitting, terms.
- Mobile: only active flow's full card renders; context from progress strip +
  browser back/forward through URL hash.
- Step forward unavailable while its save in flight; failed step check focuses
  first invalid field.
- Summary basket lines display-only (`N db`): quantity/configuration changes only
  via `Szerkesztés` deep link into product-page configurator (`?line=`, supports
  quantity); removal stays in checkout.
- Sets render as chips, not brackets: one chip row per set with instance count +
  clamped discount from order's computed data (`Order.setDiscounts` /
  `OrderLine.setState`); hover/focus chip rings member cards; incomplete set
  renders chip muted (`még nem teljes`) without discount while line keeps action
  chip.
- Every amount read from Vendure order. Contact page SHALL NOT host order form; it
  keeps contact information + links to checkout.

- **Scenario: Refresh mid-checkout** — WHEN buyer who reached Szállítás reloads →
  wizard opens on Szállítás; fields pre-filled from active order; completed steps
  collapsed to summaries.
- **Scenario: Browser back** — WHEN buyer presses back on Számlázás → wizard
  returns to Szállítás with saved values, not off checkout.
- **Scenario: Quantity edit** — WHEN buyer wants second piece of line → line
  offers `Szerkesztés` into product-page configurator with line pre-loaded;
  checkout shows updated quantity + price on return.
- **Scenario: Delivery method selection** — WHEN buyer opens checkout → offered
  methods = order's `eligibleShippingMethods` with prices; structured address
  section required when selected method `customFields.requiresAddress` true.
- **Scenario: Contact page without form** — WHEN visitor opens contact page →
  sees contact info + link to checkout, no order form.

### Delivery methods

Seed native Vendure shipping methods at backend start if missing (looked up by
code, deleted rows included, never overwritten):

| Code               | Name (hu)                                         | Price (Ft, gross) | `requiresAddress` | `requiresPickupPoint` | `deposit` | Estimated delivery (business days) |
| ------------------ | ------------------------------------------------- | ----------------- | ----------------- | --------------------- | --------- | ---------------------------------- |
| `gls-elore-utalas` | GLS házhozszállítás                               | 2 500             | true              | false                 | 0         | 1–2                                |
| `gls-utanvet`      | GLS házhozszállítás utánvéttel (előleg szükséges) | 3 500             | true              | false                 | 6 000     | 1–2                                |
| `szemelyes`        | Személyes átvétel Telkibányán                     | 0                 | false             | false                 | 0         | —                                  |
| `gls-csomagpont`   | GLS CsomagPont / CsomagAutomata                   | 2 500             | false             | true                  | 0         | 1–2                                |
| `posta`            | Magyar Posta házhozszállítás                      | 10 000            | true              | false                 | 0         | 3–7                                |

- EUR channel's `gls-sk-home` seeded with `1–2` estimated business days.
  `estimatedDeliveryDaysMin`/`Max` = nullable integers editable in dashboard; unset
  (e.g. personal pickup) → no delivery time on checkout option card.
- `posta` = legally required dummy, no fulfillment of own —
  [magyar-posta spec](magyar-posta.md).
- `deposit` = variant's payment arrangement
  ([ADR 0021](../adr/0021-barion-payment-integration.md) §1,
  [order-lifecycle spec](order-lifecycle.md)): 0 full prepay, >0 deposit at
  placement, remainder at handover — read by checkout, Barion gateway request, GLS
  label, invoice builder from variant itself, never hardcoded. Existing method
  rows carry value from `shipping-method-deposit` migration (owner dashboard edits
  keep it; seed fills only freshly created rows).
- Free shipping configured by owner in dashboard as native Vendure promotion
  (`minimum_order_amount` with `taxInclusive: true` + `free_shipping` action), not
  seeded at start. When enabled, delivery of order whose subtotal with tax — after
  line, set, coupon discounts — reaches threshold charged 0; shipping line keeps
  method price as list price.

- **Scenario: Free delivery above a threshold** — WHEN discounted subtotal with
  tax reaches 60 000 + charged method selected → shipping total 0; order total =
  discounted subtotal.
- **Scenario: Below the threshold** — WHEN discounted subtotal under 60 000 →
  method charged at own price.
- **Scenario: A coupon takes the order below the threshold** — WHEN subtotal ≥
  60 000 before coupon and under after → method charged at own price.

### Order validation

Refuse transition `AddingItems → ArrangingPayment` with message in request
language unless: order has ≥1 line, none with `invalidReason`; has customer
(`setCustomerForOrder`); shipping method selected; `termsAccepted` custom field
true (given for every order, never persisted across visits); when selected method
`requiresAddress`, shipping address has non-empty street (`streetLine1`), house
number (`streetLine2`), postcode (`postalCode`), city (refusal names missing
parts); when selected method `requiresPickupPoint`, chosen `pickupPoint` recorded
(otherwise refusal names `PICKUP_POINT`). Legacy-mutation orders exempt (carry
`deliveryMethodName`). Line validation on add/adjust = order-basket spec's
shop-API validation.

- **Scenario: Incomplete order** — WHEN buyer tries to place order missing
  contact, delivery method, required address parts or terms acceptance →
  transition refused naming what's missing.
- **Scenario: Invalid line** — WHEN line has `invalidReason` → placing refused
  until line adjusted/removed.

### Checkout details follow the active order

- Active order is checkout's only state. Form stays uneditable until active order +
  eligible shipping methods load; then shows each field's value from order.
- While basket in progress, checkout SHALL save each step onto active order via
  same native mutations submission uses (`setCustomerForOrder` only when name +
  email valid; `setOrderShippingAddress` with structured fields;
  `setOrderBillingAddress`/`unsetOrderBillingAddress`; `setOrderCustomFields` with
  `message`; `setOrderShippingMethod` on selection) whenever field value committed
  (native `change` event, also fired for autofill) + on step's `Tovább`.
- Save sends values inputs currently hold — read from form itself, so autofill +
  password managers changing values without events are saved too; response
  replaces shown order. Saves run one at a time.
- Failed save SHALL NOT block typing/submitting; submission re-reads every step's
  inputs and sends every field.
- Contact details never stored in browser; ÁSZF acceptance never saved/pre-filled.
  New basket after placed order starts empty.
- Step validation covers only its fields; server-side validation unchanged +
  authoritative.

- **Scenario: Returning to an unfinished basket** — WHEN buyer fills details then
  reloads, opens another tab or returns later → name, email, phone, addresses,
  message, delivery method pre-filled from active order; ÁSZF box unchecked.
- **Scenario: Autofill** — WHEN browser autofills a step's fields → filled values
  saved onto active order like typed ones.
- **Scenario: Next basket after an order** — WHEN buyer places order and starts
  new basket → checkout form empty.
- **Scenario: Save refused** — WHEN server refuses save (e.g. email belongs to
  registered account) → typing/submitting continue unaffected.

### Structured delivery address

- Address structured: `Utca` + `Házszám` one row; `Irányítószám` + `Város` one
  row; `Ország` dropdown; labels above inputs that wrap, never truncate.
- House number own field everywhere — stored in native `streetLine2` column
  (carrier labels need separately; never typed into street field).
- Address section visible only when selected method `requiresAddress` — or, while
  no delivery method eligible at all, once eligible methods loaded: address-gated
  storefront (EUR) would otherwise dead-end on empty method list.
- Switching to `Személyes átvétel` hides it; saved address kept but not required;
  switching back to address method shows pre-filled.
- Delivery address also carries recipient for carrier label in native columns:
  `fullName` (customer name, surname first), `phoneNumber` (customer phone, for
  carrier SMS).
- Changing country saves address + re-fetches `eligibleShippingMethods`; selected
  method no longer eligible shows unselected; wizard stays on step until chosen.

- **Scenario: Method switched to pickup** — WHEN buyer selects `Személyes átvétel`
  after entering address → address section hides; address stays saved; Áttekintés
  reachable without re-entering.

### Billing address

- Számlázás step collects billing address with same structured shape as delivery +
  required `Név` (native `fullName`) — not company form.
- Address-requiring methods: toggle `Azonos a szállítási címmel` (default on, and
  on whenever order has no billing address) keeps billing off order
  (`unsetOrderBillingAddress`); off reveals billing fields, which then must be
  complete.
- Methods without delivery address (`Személyes átvétel`, `GLS CsomagPont`): no
  toggle; billing mandatory (buyer's only address). Step says why with note by
  method kind: personal pickup keeps "személyes átvétel" wording; parcel-point
  method says address needed for invoice despite csomagponti kézbesítés.
- No billing field copied from delivery. No company/tax data collected: we don't
  sell to businesses; backend `taxNumber` order field + native `company` address
  column stay supported without site setting them.
- Invoice buyer = always `billingAddress ?? shippingAddress`.

### Payment method

Fizetés step SHALL offer exactly methods order eligible for
([ADR 0021](../adr/0021-barion-payment-integration.md) §2), every delivery
variant: methods assigned to order's channel, kept by eligibility checkers
([ADR 0022 decision 10](../adr/0022-channel-per-market-rollout.md)) — today HU
assigns Barion + bank transfer; EUR Barion alone, so EUR order step offers Barion
only and pending-order switch to bank transfer (below + confirmation page)
unavailable to it:

- **Online fizetés (Barion)** — after placement site calls
  `createBarionPaymentIntent`, redirects browser to returned `gatewayUrl`
  (full-page redirect; gateway must never sit in iframe). No success panel before
  redirect. Submit re-reads payment step's form like every step's inputs + saves
  choice onto order (`paymentChoice`).
- **Átutalás** — order parks in `ArrangingPayment`; saved choice fires unpaid
  díjbekérő at placement (demand instrument rides placement —
  [order-lifecycle spec](order-lifecycle.md)); Számlázz.hu emails it to buyer.
  Site shows success panel: díjbekérő arrives by email, paid by transfer with its
  number as reference (conversion tracking fires at placement, per
  [ADR 0021](../adr/0021-barion-payment-integration.md) §8 / issue #135). Deferred
  variant option note names deposit as díjbekérő amount.
- Server refuses `paymentChoice: "bank-transfer"` at
  `AddingItems → ArrangingPayment` transition when order channel has no enabled
  bank-transfer
  assignment, or transfer pipeline cannot settle currency (HUF only until
  Számlázz.hu pipeline reads cents). EUR storefront refusal:
  `Bank transfer settles HUF orders only — the EUR storefront pays by Barion.`
  Runs before placement and before díjbekérő demand event — hiding choice in site
  not only enforcement.
- Payment choice applies to variant arrangement
  ([ADR 0021](../adr/0021-barion-payment-integration.md) §1,
  [order-lifecycle spec](order-lifecycle.md)): full-prepay charges full total;
  deferred (`deposit` >0) charges deposit alone. Step SHALL show deposit
  disclosure when selected variant deferred — deposit + remainder come from
  arrangement data (never hardcoded) — review payment section carries same
  disclosure.

- **Scenario: Deposit disclosed** — WHEN buyer selects deferred variant and
  reaches Fizetés → both methods stay available; step discloses deposit paid now +
  remainder collected at handover, from arrangement data.

- **Basket cleared only when order truly on our end:** at placement for átutalás
  (díjbekérő obligation starts), and on **confirmed** Barion payment for gateway
  path — never on redirect itself. Vendure evicts session active-order pointer
  when resting on placed order, so after placement server-side basket empty;
  unpaid Barion order stays in view via `barionPendingOrder` (below).
- Refused payment intent (e.g. coded refusal `BARION_INTENT_FAILED` or
  `BARION_ORDER_STATE`) SHALL redirect buyer to payment confirmation page
  (`?orderCode=<order code>`, no payment id) — placed order inactive, so
  re-submitting wizard cannot retry; confirmation page owns retry (wizard local
  basket view not finished; success panel does not appear).

- **Scenario: Barion chosen** — WHEN buyer picks Barion and submits → order placed
  by unchanged sequence; site requests intent + redirects to gateway without
  intervening success panel, basket staying intact; deferred variant gateway
  charges deposit alone as single bare deposit line (order-lifecycle spec).
- **Scenario: Barion intent refused** — WHEN `createBarionPaymentIntent` returns
  coded refusal → browser redirected to confirmation page with order code, which
  renders declined view + retry button (retry refuses again while cause persists).
- **Scenario: Bank transfer chosen** — WHEN buyer picks átutalás and submits →
  order placed; basket cleared; success panel names díjbekérő email + shows
  transfer details (below).
- **Scenario: Bank transfer choice the order cannot use** — WHEN shop API submits
  `paymentChoice: "bank-transfer"` for order whose channel lacks enabled
  bank-transfer assignment or currency bank transfer can't settle → placement
  refused with `Bank transfer settles HUF orders only — the EUR storefront pays by Barion.`;
  no díjbekérő demand fires.

### Payment confirmation page

- Provide `/payment/confirmation` (unprefixed English default;
  `/hu/payment/confirmation` Hungarian, ADR 0024): `RedirectUrl` buyer lands on
  from Barion; target of confirmation email's payment link; failure/retry hub for
  Barion payments.
- Reads `orderCode` (required), `paymentId` (optional — wizard failure redirect
  omits), `token` (optional — emailed link's) from query string (zod-validated;
  no order code → declined view); polls `barionPaymentStatus(orderCode, token)`
  every ~3 s via site shop-API transport (POSKey never reaches client).
- Renders by polled status only, never redirect params:
  - **Processing** default on arrival (spinner copy; confirmation may take moment;
    polling continues) — except page reached from emailed link (token + no
    `paymentId`): there `Processing` attempt renders Failed view's actions at
    once, because buyer returning from email abandoned gateway (attempt stays
    `Processing` until Barion window expires); gateway's own return keeps waiting
    for callback.
  - **Succeeded**: confirmed order code + what happens next (számla — előlegszámla
    for deposit — arrives by email).
  - **Switched**: bank-transfer outcome (díjbekérő arrives by email) + transfer
    details.
  - **Failed**/`Expired`: decline copy + retry button
    (`createBarionPaymentIntent(orderCode, token)` again, redirect to gateway on
    success) + switch-to-transfer button
    (`switchPendingOrderToBankTransfer(orderCode, token)` then Switched view),
    offered only when polled status says order may pay by transfer (order channel
    enabled assignment + transfer pipeline currency capability — ADR 0022
    decision 10; unknown until first authorized poll answers) — server refuses
    switch itself for order bank transfer can't settle, enforced on both
    session-authorized + emailed-token paths — plus plain link back to
    `/checkout`.
- Both actions authorized by session (session that placed order — recorded on
  order at placement, so gateway-refused start can still be retried — this
  session's intent row, order's registered buyer, or session's not-yet-evicted
  placement pointer) or emailed link's token from any device; anyone else refused
  (`BARION_ORDER_STATE`); bare order code opens nothing (printed on GLS label).
- Rendered basket cleared on success or switch only when it is this order (another
  device = unrelated basket).
- Polling stops after ~5 min; page stays on Processing copy with hint to check
  confirmation email or contact shop.
- After failed payment basket renders placed order read-only (cannot be modified
  in `ArrangingPayment`): retry happens on this page, not wizard.

**Confirmation email's payment link:** Barion order's confirmation email links
this page with order token — order code signed with server secret
(`TOKEN_SECRET`; purpose prefix keeps apart from session cookies), recomputed to
verify, nothing stored — in email language, under site's primary origin. Buyer's
way back after abandoned/failed payment from any device; bank-transfer order's
email carries no link (díjbekérő is its demand).

- **Scenario: The caller's unpaid Barion order as the basket** — WHEN site loads
  with no active order but caller's session (or buyer record) started intent whose
  order is placed, unpaid, in `ArrangingPayment` → basket renders that order's
  lines read-only with fizetés-folytatása link to confirmation page; stops
  rendering once payment settles.
- **Scenario: The pending order in the checkout** — WHEN buyer opens checkout
  while rendered order is pending one (delivery methods list empty for session
  without active order; earlier steps unreachable) → wizard shows only Fizetés
  step: Barion restarts gateway payment from placed order; Átutalás closes Barion
  track server-side (`switchPendingOrderToBankTransfer` — intent rows end
  `Switched`; owner order note records choice; new Barion intents refused; switch
  refused server-side unless order channel has enabled bank-transfer assignment
  and transfer pipeline can settle currency — ADR 0022 decision 10); shows placed
  order code; steps before payment not offered; summary column renders lines
  read-only — no edit/remove, no review hint; step menu quotes placed order's own
  channel (session browsing another storefront still sees that order channel's
  options).
- **Scenario: Payment confirmed while the buyer waits** — WHEN polled status turns
  `Succeeded` → page stops polling; shows order code + what-happens-next copy.
- **Scenario: Payment failed or expired, buyer retries** — WHEN polled status
  turns `Failed`/`Expired` and buyer presses retry → site starts new intent for
  same order (new gateway payment; previous attempt id retired) + redirects to
  gateway; basket stays intact until retry confirmed.
- **Scenario: Retry from a foreign session** — WHEN retry pressed in session that
  did not place order without emailed link token → intent refused
  (`BARION_ORDER_STATE`); declined view persists.
- **Scenario: The emailed link from another device** — WHEN buyer opens
  confirmation email payment link on another device after abandoned/failed
  payment → page shows payment status; retry + switch to bank transfer both work
  (switch shows díjbekérő outcome).
- **Scenario: Polling exhausts the budget** — WHEN status stays `Processing` ~5
  min → page stops polling; keeps Processing copy + adds hint to check email or
  contact shop.

### Bank transfer details

- Give bank-transfer buyer everything needed to pay without opening díjbekérő
  (Számlázz.hu email only links it).
- Owner enters account on channel (beneficiary, account number, IBAN, SWIFT/BIC —
  `plugins/bank-transfer`); until beneficiary + account number both entered, no
  transfer details shown/sent.
- Instructions built in one server place: amount still to pay (arrangement's
  payable — deposit or full total — less order's live payments); reference
  (díjbekérő number once issued — AutoKassza's strongest pairing key,
  `docs/szamlazz-api.md` §6.4; null before exists); deadline (8 days from
  díjbekérő issue, or from now before issue).
- Hungarian surfaces show domestic account; English ones add IBAN + SWIFT for
  buyers paying from abroad. Appear in:
  - confirmation email of order placed with Átutalás ("Utalási adatok" table);
  - separate "Utalási adatok a rendelésedhez" email after switch to transfer
    (that order's confirmation carried Barion wording) — both emails wait bounded
    for díjbekérő issue + carry its number as reference; fallback wording (take
    number from Számlázz.hu email) renders only when wait runs out;
  - wizard success panel + confirmation page Switched view via
    `bankTransferInstructions(orderCode, token)` — authorized like payment page
    actions (placing session, its buyer, emailed-link holder); anyone else, order
    paid or out of `ArrangingPayment` gets null. Both panels re-read instructions
    (bounded 15 s poll — buyer waiting; emails take longer server-side wait) until
    díjbekérő number arrives (issues seconds after first load). Reference row
    always present: value waits with loading marker, becomes number once issued,
    switches to "you will get it by email" when poll runs out.

- **Scenario: A transfer order's confirmation** — WHEN order placed with Átutalás
  and owner account entered → confirmation email + success panel show beneficiary,
  account number, amount (deposit for deferred variant), díjbekérő number as
  reference (loading marker until issued; email wording once poll runs out),
  deadline.
- **Scenario: The switch to transfer** — WHEN buyer switches pending Barion order
  to bank transfer → transfer-details email follows; Switched view shows same
  details on any device holding emailed link.
- **Scenario: No account entered** — WHEN channel beneficiary/account number
  empty → no transfer table shown/sent; díjbekérő still issued.

### Order submission

Place order with these native shop-API mutations, in order, each result checked
before next:

1. `addItemToOrder` / `adjustOrderLine` / `removeOrderLine` while building basket
   (basket spec);
2. `setCustomerForOrder` — email, first/last name (surname first), `phoneNumber`;
3. `setOrderShippingAddress` — structured address (street `streetLine1`, house
   number `streetLine2`, postcode, city, shop `countryCode`, recipient `fullName` +
   `phoneNumber`); required only when method `requiresAddress`;
4. `setOrderShippingMethod` — one of `eligibleShippingMethods`;
5. `setOrderBillingAddress` — billing step's own address with `fullName`, or
   `unsetOrderBillingAddress` when toggle keeps billing off (billing section);
6. `setOrderCustomFields` — `message`, `termsAccepted`, payment step's choice
   (`paymentChoice`);
7. `transitionOrderToState("ArrangingPayment")` — order placed; buyer's payment
   choice (below) decides next steps without changing sequence.

Prices, set discounts, delivery, total = order's own (price authority: server
pricing strategy + promotions, ADR 0002).

- On `AddingItems → ArrangingPayment` backend SHALL email buyer confirmation
  (subject `Köszönjük a rendelésed: <rendelésszám>`) + owner notification (subject
  `Új rendelés: <rendelésszám>`), both with per-product details, discount summary,
  order code.
- Email delivery via Cloudflare Email Sending (REST); previews/dev use file
  transport, physically cannot email buyer.
- Confirmation in order language; notification always Hungarian (subject, labels,
  product, material, delivery names), whatever buyer language.
- Confirmation payment paragraph follows saved payment choice + arrangement:
  - Barion — card payment on Barion's page, then számla (deposit: előlegszámla) by
    email, plus payment link (payment confirmation section);
  - Átutalás — díjbekérő (deposit: for deposit) by email, paid by transfer with
    díjbekérő number as reference, then számla (deposit: előlegszámla);
  - deposit adds remainder collected by courier. No saved choice → neutral
    wording naming both methods.
- Per-product description built server-side from each line's `selections` +
  product's canonical definition: visible fields only; indented by dependency
  depth; choice labels + material/thread-colour labels in order language (`hu`
  fallback); toggles as Igen/Nem; custom choice value `Egyedi: <value>`; line
  title = product name; length-priced line shows length.
- Each product = heading (number, title, quantity) over label: value list; no
  option prices/subtotals in buyer confirmation + owner notification alike.
- Ready-made lines (no definition): no configuration rows — ready-made product
  with option groups lists ordered variant's options instead ("group: option", in
  email language); lead product list with list renumbered (both emails); owner
  notification marks them (`[RAKTÁRI]`) + links each to ordered variant's
  dashboard page ("Termék megnyitása") — line whose variant/product no longer
  resolves (soft-deleted on legacy order) carries no link.
- Neither email SHALL promise shipping time for ready-made lines: chosen delivery
  method governs shipping/pickup; emails carry no per-line or summary
  stock/shipping copy.
- Every confirmation names order's production time — longest line's, from
  products' dashboard-configurable production time (configurator default 3 weeks,
  ready-made 1 week) — worded in email language; production time not shipping
  promise.
- Delivery SHALL be own row (method name + price, or "ingyenes" when promotion
  zeroed charged price); only price in confirmation is order total.
- Discount summary generated from order's discount adjustments, one line per
  promotion: set discount names covered products by displayed line numbering;
  coupon (order-level discount) names promotion + code (`<név> (<KÓD>): −<összeg>`)
  without product list.
- Both emails SHALL show delivery address (street + house number, then postcode +
  city) when order has one, and billing details: buyer's own billing address
  (name, street + house number, postcode + city) when given, else "same as the
  delivery address".

- **Scenario: Successful submission** — WHEN complete order transitioned to
  `ArrangingPayment` → buyer sees confirmation with order code; new empty basket
  starts; both emails sent with details built from lines' `selections`; order not
  kept active.
- **Scenario: Submission failure** — WHEN any step refused or network request
  fails → buyer sees generic error message + failure reason (network error, server
  error with HTTP status, or backend message) + reference code (order's native
  code); buyer can retry; order stays intact; error report kind `order` with
  reference code sent to `/client-errors` (logs to Workers Logs).

### Legacy orders

- `submitQuoteOrder` mutation + quote-order plugin removed after native checkout
  replaced them (roadmap S5, ADR 0013 decision 8).
- Legacy-flow orders preserved as placed: legacy-era custom fields (delivery
  method/price/free, order total, set-discount summary on order; line `title`,
  `detailsJson`, `quoted*` prices) archived into one private order note per legacy
  order; columns dropped (`archive-legacy-order-snapshots` migration) — legacy
  orders' variants 0-priced placeholders, so notes are only place data existed.
  `configText`, `selections`, `lengthCm` stay custom fields. No code re-resolves or
  re-prices placed order line.
- Dashboard order-detail table shows each line's product (linked to product page) +
  configuration (`configText`) — configurable product has one variant; choices
  live on line (ADR 0016). `configText` = owner summary, always Hungarian,
  whatever buyer language. Server computes + stores `configText` in background
  write shortly after line transaction commits, never inside buyer request, so
  racing read may see field empty. Lines of pre-ADR-0016 orders keep
  per-combination variant, now soft-deleted, also show its name.

### Browser error reporting

Report uncaught browser errors + unhandled promise rejections on every page to
`/client-errors` (kind `uncaught`), never API host, so reports arrive when API
unreachable. Reporting SHALL never break page.

### Conversion tracking

Record Google Ads conversion (`gtag('event', 'conversion')` via GTM data layer)
when backend accepts submission, carrying order total (Vendure order total with
tax, in order currency) + same transaction identifier stored with order. No
conversion when submission fails. Call only _pushed_ into data layer
unconditionally; transmission depends on marketing consent (see consent-tracking
spec).

- **Scenario: Successful submission** — WHEN backend accepts order → conversion
  event recorded with order total (HUF) + transaction identifier stored with order.
- **Scenario: Submission failure** — WHEN backend rejects submission or network
  request fails → no conversion event recorded.
