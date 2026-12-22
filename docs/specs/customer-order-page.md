# Customer order page

Lets buyers follow a placed order from the site and pay what it owes:
`/orders/<code>` shows details, updates and available payment actions for the
order's current state; `/orders` recovers access by email. It absorbs the
payment confirmation page — `/payment/confirmation` stays as a thin redirect
for already-sent emails. Access is decided by one server-side seam
([ADR 0028](../adr/0028-customer-order-page.md)); nothing is reachable without
it. The lifecycle's state gates live in the
[order-lifecycle spec](order-lifecycle.md); this spec covers what the buyer
sees and can do.

## Requirements

### Access model

The backend SHALL decide order access in one server-side seam
(`canAccessCustomerOrder`) that every buyer-facing read and action uses.
Authorization, in order:

- the request carries the order-scoped session cookie for that order code;
- the request names a matching `accessToken` argument;
- the current session's `placementSessionId` matches the order's (the guest
  session that placed it);
- the order's customer is registered and the acting user is that user
  (`ctx.activeUserId === order.customer.user.id`).

The system SHALL expose on the shop API:

- `customerOrder(orderCode, accessToken)` — the order view (below). Returns
  `null` when unauthorized and never throws: unknown code, wrong token,
  expired cookie and revoked token are all `null`.
- `exchangeCustomerOrderToken(orderCode, accessToken)` — validates the token,
  sets the short-lived order-scoped session cookie and returns the view;
  `null` on an invalid token.
- `requestCustomerOrderLink(email, orderCode)` — always returns `true` (the
  recovery flow below).

Guest orders carry a nullable internal Order custom field `accessToken`: random,
generated on first use, revocable and rotatable, independent of `TOKEN_SECRET`.
Rotating it invalidates the previous link and any cookie minted from it. The
token travels only in the recovery email's URL (`?t=…`); the site exchanges it
on landing — setting the cookie and stripping the parameter
(`history.replaceState`) — so the capability never rests in the URL, browser
history or script-readable storage. The order-scoped cookie authorizes that
order code only, is httpOnly and short-lived (hours; a new exchange re-issues
it); it is not the checkout session and carries no basket or identity.

The system SHALL provide no login or registration UI in order-page flows: the
registered-user rule lives in the seam, and linking guest orders to accounts at
registration (`registerCustomerAccount`) is future work. A registered user's
own orders open without a token.

- **Scenario: The placing session opens the order**
  - WHEN the guest session that placed the order opens `/orders/<code>`
  - THEN the full order view renders (its `placementSessionId` matches)
- **Scenario: Another device without the token**
  - WHEN a visitor opens `/orders/<code>` in a session that did not place it
  - THEN `customerOrder` returns `null` and the page shows the generic refusal
    view with the recovery form
- **Scenario: The emailed token**
  - WHEN the buyer opens `/orders/<code>?t=<accessToken>`
  - THEN the site exchanges it for the cookie, renders the order, and the
    address bar no longer carries the token
- **Scenario: A rotated token**
  - WHEN a newer recovery email has rotated `accessToken`
  - THEN the older link returns `null` and the page shows the refusal view
- **Scenario: A registered user's own order**
  - WHEN a registered customer opens one of their own orders
  - THEN the page renders without any token
- **Scenario: A registered user and a stranger's code**
  - WHEN a registered customer opens an order whose customer is someone else
  - THEN `customerOrder` returns `null`

### The order view

`CustomerOrder` SHALL carry: order `code`, `state`, `currencyCode`,
`createdAt`, `paymentArrangement` (`full` or `deposit`), `outstandingAmount`
(what the customer still owes — 0 when covered), `codRemainderAmount` (null
for non-COD; the amount the courier collects), `totals` (subTotal, shipping,
totalWithTax, depositAmount), `lines` (product name, product slug when one
exists, quantity, unit and line prices with tax, one-line human-readable
configuration summary), recorded `payments` (amount, method, state, date),
`delivery` (method, tracking URL when one exists, address), `billing` address,
`updates` feed (below) and `paymentOptions` (below). The view shows full order
details with no PII masking — the buyer reads their own data.

`paymentOptions` is the server's authority: the page renders exactly what it
returns and never invents an option. The system SHALL derive it:

- `ArrangingPayment`, unpaid: `barion` and `bank-transfer` (HU orders only)
  for the outstanding total — checkout semantics (full or deposit per the
  arrangement);
- `ArrangingAdditionalPayment`: `barion` and `bank-transfer` (HU orders only)
  for the deficit;
- `DepositPaid` (COD): `[]` — the remainder is collected at delivery;
- covered or settled orders: `[]`.

- **Scenario: The unpaid order's options**
  - WHEN a HU order rests in `ArrangingPayment` with nothing paid
  - THEN `paymentOptions` offers barion and bank-transfer for the full total
    (or deposit, per the arrangement)
- **Scenario: The EUR order's options**
  - WHEN an EUR order carries a deficit
  - THEN `paymentOptions` offers barion only (bank transfer is HUF-only)
- **Scenario: Nothing owed**
  - WHEN the order is covered or settled
  - THEN `paymentOptions` is empty and no payment actions render

### The /orders recovery flow

The site SHALL provide `/orders` (English default; `/hu/orders`, `/sk/orders`
per locale): a form for the buyer's email and order code, submitting
`requestCustomerOrderLink(email, orderCode)`. It SHALL always show the same
generic confirmation whatever matched — leaking nothing about which orders
exist. On a match the backend emails the order's buyer address the capability
link `{originDomain}{localePrefix}/orders/{code}?t={accessToken}` — prefix
from the order's language (`hu → /hu`, `sk → /sk`, English unprefixed), email
in the order's language. Each recovery email rotates the token, so only the
newest link works. The mutation sends at most one email per call; this spec
sets no rate for it.

- **Scenario: A matching email and code**
  - WHEN called with the buyer's email and code of their placed order
  - THEN `true` is returned, the capability-link email is sent there, and the
    page shows the generic confirmation
- **Scenario: No match**
  - WHEN email and code do not match one placed order
  - THEN `true` is still returned with the same confirmation; no email is sent
- **Scenario: Only the code is known**
  - WHEN someone submits an order code (printed on the GLS label) with a
    non-matching email
  - THEN no email is sent and the response is indistinguishable from a match

### The order page

The site SHALL provide `/orders/<code>` (English default; `/hu/orders/<code>`,
`/sk/orders/<code>` per locale) rendering the order view, showing per state:

- always: code, state, placed date, currency, lines with configuration
  summaries, totals, recorded payments, delivery (with tracking link when one
  exists) and billing address, outstanding amount and — on COD — the remainder
  collected at delivery;
- `ArrangingPayment`, unpaid: payment actions — Barion for the outstanding
  amount (full or deposit per arrangement, checkout's intent semantics) and,
  on HU orders, the switch to bank transfer (pending-order switch semantics);
  a transfer-parked order shows transfer details with the díjbekérő's number
  as reference;
- `ArrangingAdditionalPayment`: deficit actions — Barion for the deficit and,
  on HU orders, bank transfer (delta díjbekérő, with transfer details once
  issued);
- `DepositPaid` (COD): no payment actions; the page names the remainder the
  courier collects;
- covered or settled: no payment actions.

Payment actions and status polling use the same access model as the view: the
Barion intent, switch to transfer and status query accept the order-scoped
cookie beside their existing paths (placing session, payment link's token). The
page SHALL offer no cancellation or refund request actions — the roadmap's
customer order management follow-up covers them.

### The updates feed

The page SHALL show the order's updates feed: dated entries with a kind
(`state`, `payment`, `modification`, `shipping`, `note`), a coded `messageCode`
worded per locale by site dictionaries (ADR 0015), optional message arguments
and an optional tracking link. The feed composes structured lifecycle events —
state transitions, recorded payments, saved modifications (what changed, never
the owner's internal refusal reasons), GLS shipping and tracking (handed over,
in transit, delivered) — and the order's **public** notes. Private owner notes
never leave the dashboard.

- **Scenario: The state timeline**
  - WHEN the buyer opens the page of a shipped order
  - THEN the feed shows state transitions and the shipping entry with tracking
    link
- **Scenario: A private note stays private**
  - WHEN the owner leaves a private order note
  - THEN the feed shows nothing for it

### Barion landing and polling

Barion's `RedirectUrl` SHALL land on `/orders/<code>?paymentId=…` (the origin
the buyer started from, [ADR 0021](../adr/0021-barion-payment-integration.md)
§5's multi-domain rule; locale prefix from the order's language). While the
latest Barion attempt is pending, a status banner at the top shows Processing
copy and polls the shop API every ~3 seconds — the browser never queries the
gateway (POSKey must not reach the client). On resolution the banner shows
confirmation (and the view re-reads the settled state) or decline copy with
payment actions available again on failure. Polling stops after ~5 minutes;
the page keeps the last copy with the hint to check email or contact the shop.
The banner never blocks the order details below it.

- **Scenario: The gateway return**
  - WHEN the buyer returns from Barion to `/orders/<code>?paymentId=…`
  - THEN the page shows the status banner, polls, and resolves with the
    payment's verdict
- **Scenario: Polling exhausts the budget**
  - WHEN the attempt stays pending for ~5 minutes
  - THEN polling stops, the banner keeps its copy and adds the hint

### The /payment/confirmation thin redirect

`/payment/confirmation` (unprefixed English route and its `en/`, `hu/`, `sk/`
variants) SHALL be a thin redirect: reads the query string (zod-validated) and
forwards to `/orders/<code>` preserving `paymentId` and `token`. Already-sent
email links keep working; it renders no confirmation UI. A query without an
order code forwards to `/orders`. The payment link's token keeps its old power
on the order page: it authorizes the status banner and payment actions as it
authorized the confirmation page — the full view still follows the access
model, so a visitor holding only that token sees the banner and actions, not
the order details.

- **Scenario: An already-sent email's payment link**
  - WHEN the buyer opens `/payment/confirmation?orderCode=…&token=…`
  - THEN the redirect lands on `/orders/<code>` preserving the query, and the
    page shows the payment banner and actions
- **Scenario: A bare order URL without a token**
  - WHEN a stranger or another device opens `/orders/<code>` without a token
  - THEN the generic refusal view offers the recovery form

### Email touchpoints

The system SHALL send:

- the order page capability link `{siteBase}{localePrefix}/orders/<code>?t=<token>`
  in **every** order confirmation email (Barion and bank transfer alike), in
  the order's language, so the buyer can open it from any browser (exchanged
  for the cookie on landing; `/orders` recovery rotates the token and
  invalidates older links);
- an "additional payment required" email when the order enters
  `ArrangingAdditionalPayment` **from `Modifying`** (an owner modification
  raised the total): the deficit, payment options and order link, in the
  order's language;
- a "COD remainder updated" email when the order enters `DepositPaid` **from
  `Modifying`**: the updated remainder the courier collects and the order link,
  in the order's language.

The automatic GLS settle-on-delivery hop
(`Shipped → Modifying → ArrangingAdditionalPayment`) SHALL NOT email: it passes
through `Modifying` by machine, the buyer is present at handover, and it is not
a modification update. A deficit paid through the page surfaces to the owner as
a private order note — the buyer-facing confirmation is the status banner and
the state in the feed.

- **Scenario: The confirmation email carries the order link**
  - WHEN an order confirmation email is sent (any payment method)
  - THEN it links the order page in the order's language with the capability
    token, openable from any browser
- **Scenario: A raised order emails the buyer**
  - WHEN the owner saves a raise on a paid order and it leaves `Modifying` into
    `ArrangingAdditionalPayment`
  - THEN the buyer gets the additional-payment email with deficit and link
- **Scenario: A raised COD order emails the buyer**
  - WHEN the owner saves a raise on a `DepositPaid` order and it returns to
    `DepositPaid`
  - THEN the buyer gets the COD-remainder-updated email
- **Scenario: The machine hop emails nothing**
  - WHEN the GLS settle-on-delivery leg moves the order
    `Shipped → Modifying → ArrangingAdditionalPayment`
  - THEN no additional-payment email is sent

### Additional payments

Lifecycle gates are unchanged: leaving `Modifying` requires every modification
settled, and `ArrangingAdditionalPayment` is entered only while
`paid < orderTotal` ([order-lifecycle spec](order-lifecycle.md)). Collection
paths per state:

- **Unpaid order (`ArrangingPayment`)**: an increase needs no new machinery —
  the next Barion intent charges the updated total (or deposit), and a
  bank-transfer order's díjbekérő is withdrawn and re-issued for the updated
  total (order-lifecycle spec). The page offers exactly the checkout's two
  methods for the outstanding amount.
- **Deficit (`ArrangingAdditionalPayment`)**: Barion starts a new gateway
  payment for the deficit (one attempt row per intent). On HU orders the buyer
  can choose bank transfer: a **delta díjbekérő** for the deficit is issued —
  unpaid, the demand instrument's payment method, the checkout's 8-day
  deadline, delivered by Számlázz.hu's own email. It issues once per deficit (a
  further raise issues its own), and the díjbekérő's withdrawal rule treats it
  like any open díjbekérő. Transfer money reconciles through Számlázz.hu IPN
  and the sweep, which act in `ArrangingAdditionalPayment` too. EUR orders pay
  deficits by Barion only.
- **COD increase (`DepositPaid`)**: no online payment — the increase joins the
  remainder the GLS courier collects; `Modifying → DepositPaid` exits without a
  new payment and the buyer is emailed the updated remainder.
- **Post-settlement increase**: when the settlement document (számla or
  végszámla) exists, the paid increase is documented by a **positive
  helyesbítő számla** referencing that document, issued once per payment; the
  original is never re-issued.

- **Scenario: The deficit paid by card**
  - WHEN the buyer pays the deficit by Barion from the order page and it
    settles
  - THEN the payment records, the order settles, and an invoiced order's
    settlement document is corrected by one positive helyesbítő
- **Scenario: The deficit paid by transfer**
  - WHEN the buyer switches a HU order's deficit to bank transfer and it arrives
  - THEN the delta díjbekérő demanded it, the IPN (or sweep) records the
    payment, and the order settles
- **Scenario: A raised COD order**
  - WHEN the owner raises a `DepositPaid` order's total
  - THEN the page offers no online payment, shows the increased remainder, and
    the buyer is emailed
- **Scenario: A second raise**
  - WHEN an already-raised, already-invoiced order is raised again and the new
    deficit is paid
  - THEN each paid increase has its own positive helyesbítő — none issued twice
