# Customer order page

Lets buyers follow a placed order from the site and pay what it owes: the
`/orders/<code>` page shows the order's details, its updates and the payment
actions available in its current state, and `/orders` recovers access by email.
It absorbs the payment confirmation page — `/payment/confirmation` stays only
as a thin redirect so already-sent emails keep working. Access is decided by
one server-side seam ([ADR 0028](../adr/0028-customer-order-page.md)); nothing
about an order is reachable without it. The lifecycle's state gates are the
[order-lifecycle spec](order-lifecycle.md)'s; this spec covers what the buyer
sees and can do.

## Requirements

### Access model

The backend SHALL decide order access in one server-side seam
(`canAccessCustomerOrder`) that every buyer-facing order read and order action
goes through. Authorization, in order:

- the request carries the order-scoped session cookie for that order code;
- the request names a matching `accessToken` argument;
- the current session's `placementSessionId` matches the order's (the guest
  session that placed it);
- the order's customer is a registered user and the acting user is that user
  (`ctx.activeUserId === order.customer.user.id`).

The system SHALL expose on the shop API:

- `customerOrder(orderCode, accessToken)` — the order view (below). It SHALL
  return `null` when unauthorized and never throw: an unknown code, a wrong
  token, an expired cookie and a revoked token are all the same `null`.
- `exchangeCustomerOrderToken(orderCode, accessToken)` — validates the token,
  sets the short-lived order-scoped session cookie and returns the view (so
  the page renders immediately); `null` on an invalid token.
- `requestCustomerOrderLink(email, orderCode)` — always `true` (the recovery
  flow below).

Guest orders carry a per-order `accessToken` — a nullable internal Order
custom field. It is a random value generated on first use, revocable and
rotatable, and independent of `TOKEN_SECRET`; rotating it invalidates the
previous link and any session cookie minted from it. The token travels only
in the recovery email's URL (`?t=…`); the site exchanges it on landing —
`exchangeCustomerOrderToken` sets the cookie and the page strips the parameter
from the address bar (`history.replaceState`) — so the capability never rests
in the URL, the browser history or script-readable storage. The order-scoped
session cookie authorizes that one order code only, is httpOnly, and is
short-lived (hours — a new exchange re-issues it); it is not the checkout
session and carries no basket or identity.

The system SHALL provide no login or registration UI in the order page's
flows: the registered-user rule lives in the seam, and linking guest orders to
accounts at registration (`registerCustomerAccount`) is future work. A
registered user's own orders open without any token.

- **Scenario: The placing session opens the order**
  - WHEN the guest session that placed the order opens `/orders/<code>`
  - THEN the page renders the full order view (the session's
    `placementSessionId` matches)
- **Scenario: Another device without the token**
  - WHEN a visitor opens `/orders/<code>` in a session that did not place the
    order
  - THEN `customerOrder` returns `null` and the page renders the generic
    refusal view with the recovery form
- **Scenario: The emailed token**
  - WHEN the buyer opens a recovery link `/orders/<code>?t=<accessToken>`
  - THEN the site exchanges it for the order-scoped cookie, renders the order,
    and the address bar no longer carries the token
- **Scenario: A rotated token**
  - WHEN a newer recovery email has rotated the order's `accessToken`
  - THEN the older link returns `null` and the page renders the generic
    refusal view
- **Scenario: A registered user's own order**
  - WHEN a registered customer opens one of their own orders
  - THEN the page renders without any token
- **Scenario: A registered user and a stranger's code**
  - WHEN a registered customer opens an order whose customer is somebody else
  - THEN `customerOrder` returns `null`

### The order view

`CustomerOrder` SHALL carry: the order `code`, `state`, `currencyCode`,
`createdAt`, the `paymentArrangement` (`full` or `deposit`), the
`outstandingAmount` (what the customer still owes — 0 when covered), the
`codRemainderAmount` (null for a non-COD order; the amount the courier
collects), the `totals` (subTotal, shipping, totalWithTax, depositAmount),
the `lines` (product name, product slug when one exists, quantity, unit and
line prices with tax, and a human-readable one-line summary of the line's
configuration), the recorded `payments` (amount, method, state, date), the
`delivery` (method, tracking URL when one exists, address), the `billing`
address, the `updates` feed (below) and the `paymentOptions` (below). The
view shows the full order details with no PII masking — the buyer is reading
their own data.

`paymentOptions` is the server's authority — the page renders exactly what it
returns and never invents an option. The system SHALL derive it:

- `ArrangingPayment`, unpaid: `barion` and `bank-transfer` (HU orders only)
  for the outstanding total — the checkout's semantics (full or deposit per
  the arrangement);
- `ArrangingAdditionalPayment`: `barion` and `bank-transfer` (HU orders only)
  for the deficit;
- `DepositPaid` (COD): no options (`[]`) — the remainder is collected at
  delivery;
- covered or settled orders: `[]` (nothing to pay).

- **Scenario: The unpaid order's options**
  - WHEN a HU order rests in `ArrangingPayment` with nothing paid
  - THEN `paymentOptions` offers barion and bank-transfer for the full total
    (or the deposit, per the arrangement)
- **Scenario: The EUR order's options**
  - WHEN an EUR order carries a deficit
  - THEN `paymentOptions` offers barion only (bank transfer settles HUF
    orders only)
- **Scenario: Nothing owed**
  - WHEN the order is covered or settled
  - THEN `paymentOptions` is empty and the page renders no payment actions

### The /orders recovery flow

The site SHALL provide the recovery page at `/orders` (the English default
route, `/hu/orders` and `/sk/orders` per locale): a form asking for the
buyer's email and the order code, submitting
`requestCustomerOrderLink(email, orderCode)`. The page SHALL always show the
same generic confirmation whatever the backend matched — the response leaks
nothing about which orders exist. On a match the backend emails the order's
buyer address the capability link
`{originDomain}{localePrefix}/orders/{code}?t={accessToken}` — the prefix from
the order's own language (`hu → /hu`, `sk → /sk`, English unprefixed), the
email written in the order's language. Each recovery email rotates the
token, so only the newest link works. The mutation sends at most one email
per call; this spec sets no rate for it.

- **Scenario: A matching email and code**
  - WHEN `requestCustomerOrderLink` is called with the buyer's email and the
    order code of their placed order
  - THEN `true` is returned, the capability-link email is sent to that
    address, and the page shows the generic confirmation
- **Scenario: No match**
  - WHEN the email and the code do not match one placed order
  - THEN `true` is still returned and the page shows the same generic
    confirmation; no email is sent
- **Scenario: Only the code is known**
  - WHEN someone submits an order code (it is printed on the GLS label) with
    an email that does not match it
  - THEN no email is sent and the response is indistinguishable from a match

### The order page

The site SHALL provide the order page at `/orders/<code>` (the English
default route, `/hu/orders/<code>` and `/sk/orders/<code>` per locale)
rendering the order view. The page SHALL show, per order state:

- always: the code, the state, the placed date, the currency, the lines with
  their configuration summaries, the totals, the recorded payments, the
  delivery (with the tracking link when one exists) and the billing address,
  the outstanding amount and — on a COD order — the remainder collected at
  delivery;
- `ArrangingPayment`, unpaid: the payment options' actions — Barion for the
  outstanding amount (full or deposit per the arrangement, the checkout's
  intent semantics) and, on a HU order, the switch to bank transfer (the
  pending-order switch semantics); a transfer-parked order shows the transfer
  details with the díjbekérő's number as the reference;
- `ArrangingAdditionalPayment`: the deficit's actions — Barion for the
  deficit and, on a HU order, bank transfer for the deficit (the delta
  díjbekérő, with the transfer details once issued);
- `DepositPaid` (COD): no payment actions — the page names the remainder the
  courier collects;
- covered or settled: no payment actions.

The page's payment actions and status polling are authorized by the same
access model as the view: the Barion intent, the switch to transfer and the
status query accept the order-scoped session cookie beside the paths they
already accept (the placing session, the payment link's token). The page
SHALL offer no cancellation or refund request actions — the roadmap's
customer order management follow-up covers them.

### The updates feed

The page SHALL show the order's updates feed: dated entries, each with a kind
(`state`, `payment`, `modification`, `shipping`, `note`), a coded
`messageCode` worded per locale by the site's dictionaries (the coded
buyer-visible value pattern, ADR 0015), optional message arguments and an
optional tracking link. The feed composes the structured lifecycle events —
state transitions, recorded payments, saved modifications (what changed,
never the owner's internal refusal reasons), GLS shipping and tracking
(handed over, in transit, delivered) — and the order's **public** notes.
Private owner notes never leave the dashboard: the feed carries public ones
only.

- **Scenario: The state timeline**
  - WHEN the buyer opens the order page of an order that was shipped
  - THEN the feed shows the state transitions and the shipping entry with the
    tracking link
- **Scenario: A private note stays private**
  - WHEN the owner leaves a private order note on the order
  - THEN the feed shows nothing for it

### Barion landing and polling

Barion's `RedirectUrl` SHALL land on `/orders/<code>?paymentId=…` (the origin
the buyer started from, [ADR 0021](../adr/0021-barion-payment-integration.md)
§5's multi-domain rule; the locale prefix from the order's language). While
the latest Barion attempt is pending, the page shows a status banner at the
top (Processing copy) and polls through the shop API every ~3 seconds — the
browser never queries the gateway (the POSKey must not reach the client).
When the attempt resolves, the banner shows the confirmation on success (and
the order view re-reads the settled state) or the decline copy with the
payment actions available again on failure. Polling stops after ~5 minutes
and the page keeps the last copy with the hint to check the email or contact
the shop. The banner never blocks the order details below it.

- **Scenario: The gateway return**
  - WHEN the buyer comes back from the Barion gateway to
    `/orders/<code>?paymentId=…`
  - THEN the page shows the status banner, polls, and the banner resolves
    with the payment's verdict
- **Scenario: Polling exhausts the budget**
  - WHEN the attempt stays pending for ~5 minutes
  - THEN the page stops polling, keeps the banner's copy and adds the hint to
    check the email or contact the shop

### The /payment/confirmation thin redirect

`/payment/confirmation` (the unprefixed English route and its `en/`, `hu/`,
`sk/` variants) SHALL be a thin redirect: it reads the query string
(zod-validated) and forwards to `/orders/<code>` preserving `paymentId` and
`token`. Already-sent emails' links keep working; the page renders no
confirmation UI of its own. A query without an order code forwards to
`/orders`. The payment link's token keeps its old power on the order page: it
authorizes the status banner and the payment actions exactly as it authorized
the confirmation page — the full order view still follows the access model,
and a visitor holding only that token sees the banner and actions, not the
order details.

- **Scenario: An already-sent email's payment link**
  - WHEN the buyer opens a confirmation email's payment link
    (`/payment/confirmation?orderCode=…&token=…`)
  - THEN the redirect lands on `/orders/<code>` with the query preserved, and
    the page shows the payment banner and actions
- **Scenario: A bare order URL without a token**
  - WHEN a stranger or another device opens `/orders/<code>` without a token
  - THEN the generic refusal view offers the recovery form

### Email touchpoints

The system SHALL send:

- the order page capability link `{siteBase}{localePrefix}/orders/<code>?t=<token>` in
  **every** order confirmation email (Barion and bank transfer alike), in the
  order's language, so the buyer can open it from any browser (exchanged for
  the order-scoped cookie on landing; `/orders` recovery rotates the token and
  invalidates older links);
- an "additional payment required" email when the order enters
  `ArrangingAdditionalPayment` **from `Modifying`** (an owner modification
  raised the total): the deficit, the payment options and the order capability
  link, in the order's language;
- a "COD remainder updated" email when the order enters `DepositPaid` **from
  `Modifying`**: the updated remainder the courier collects and the order
  capability link, in the order's language.

The automatic GLS settle-on-delivery hop
(`Shipped → Modifying → ArrangingAdditionalPayment`) SHALL NOT email: it
passes through `Modifying` by machine, the buyer is present at the handover,
and it is not a modification update. A deficit paid through the page surfaces
to the owner as a private order note — the buyer-facing confirmation is the
status banner and the state the feed shows.

- **Scenario: The confirmation email carries the order link**
  - WHEN an order confirmation email is sent (any payment method)
  - THEN it links the order page in the order's language with the order's
    capability token, openable from any browser
- **Scenario: A raised order emails the buyer**
  - WHEN the owner saves a raise on a paid order and the order leaves
    `Modifying` into `ArrangingAdditionalPayment`
  - THEN the buyer gets the additional-payment-required email with the
    deficit and the order link
- **Scenario: A raised COD order emails the buyer**
  - WHEN the owner saves a raise on a `DepositPaid` order and the order
    returns to `DepositPaid`
  - THEN the buyer gets the COD-remainder-updated email
- **Scenario: The machine hop emails nothing**
  - WHEN the GLS settle-on-delivery leg moves the order
    `Shipped → Modifying → ArrangingAdditionalPayment`
  - THEN no additional-payment email is sent

### Additional payments

The lifecycle gates are unchanged: leaving `Modifying` requires every
modification settled, and `ArrangingAdditionalPayment` is entered only while
`paid < orderTotal` (the [order-lifecycle spec](order-lifecycle.md)). The
collection paths per state:

- **Unpaid order (`ArrangingPayment`)**: an increase needs no new machinery —
  the next Barion intent charges the updated total (or deposit), and a
  bank-transfer order's díjbekérő is withdrawn and re-issued for the updated
  total (the order-lifecycle spec). The page offers exactly the checkout's
  two methods for the outstanding amount.
- **Deficit (`ArrangingAdditionalPayment`)**: Barion starts a new gateway
  payment for the deficit (one attempt row per intent, as today). On a HU
  order the buyer can choose bank transfer: a **delta díjbekérő** for the
  deficit is issued — unpaid, the demand instrument's payment method, the
  checkout's 8-day deadline, delivered by Számlázz.hu's own email. It issues
  once per deficit (a further raise issues its own), and the díjbekérő's
  withdrawal rule treats it like any open díjbekérő. Transfer money
  reconciles through the Számlázz.hu IPN and the sweep, which act in
  `ArrangingAdditionalPayment` too (the order-lifecycle spec). EUR orders pay
  deficits by Barion only.
- **COD increase (`DepositPaid`)**: no online payment — the increase joins
  the remainder the GLS courier collects; `Modifying → DepositPaid` exits
  without a new payment and the buyer is emailed the updated remainder.
- **Post-settlement increase**: when the order's settlement document (számla
  or végszámla) exists, the paid increase is documented by a **positive
  helyesbítő számla** referencing that document, issued once per payment
  (the order-lifecycle spec); the original document is never re-issued.

- **Scenario: The deficit paid by card**
  - WHEN the buyer pays the deficit by Barion from the order page and the
    payment settles
  - THEN the payment records on the order, the order settles, and an invoiced
    order's settlement document is corrected by one positive helyesbítő
- **Scenario: The deficit paid by transfer**
  - WHEN the buyer switches the deficit to bank transfer on a HU order and
    the transfer arrives
  - THEN the delta díjbekérő demanded it, the IPN (or the sweep) records the
    payment, and the order settles
- **Scenario: A raised COD order**
  - WHEN the owner raises a `DepositPaid` order's total
  - THEN the page offers no online payment, shows the increased remainder,
    and the buyer is emailed
- **Scenario: A second raise**
  - WHEN an already-raised, already-invoiced order is raised again and the
    new deficit is paid
  - THEN each paid increase has its own positive helyesbítő — none issued
    twice
