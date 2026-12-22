# Customer order page

Lets buyers follow a placed order and pay what it owes: `/orders/<code>` shows
details, updates and payment actions for its current state; `/orders` recovers
access by email. It absorbs the payment confirmation page — `/payment/confirmation`
stays a thin redirect for already-sent emails. Access is decided by one
server-side seam ([ADR 0028](../adr/0028-customer-order-page.md)); nothing is
reachable without it. Lifecycle state gates live in the
[order-lifecycle spec](order-lifecycle.md); this spec covers what the buyer sees
and can do.

## Requirements

### Access model

- Backend decides order access in one server-side seam
  (`canAccessCustomerOrder`) used by every buyer-facing read and action.
- Authorization, in order: (1) request carries the order-scoped session cookie
  for that order code; (2) request names a matching `accessToken` argument; (3)
  current session's `placementSessionId` matches the order's (guest session that
  placed it); (4) order's customer is registered and acting user is that user
  (`ctx.activeUserId === order.customer.user.id`).
- Shop API exposes:
  - `customerOrder(orderCode, accessToken)` — order view (below); returns `null`
    when unauthorized, never throws: unknown code, wrong token, expired cookie,
    revoked token all `null`.
  - `exchangeCustomerOrderToken(orderCode, accessToken)` — validates token, sets
    short-lived order-scoped session cookie, returns view; `null` if invalid.
  - `requestCustomerOrderLink(email, orderCode)` — always returns `true`
    (recovery flow below).
- Guest orders carry nullable internal Order custom field `accessToken`: random,
  generated on first use, revocable/rotatable, independent of `TOKEN_SECRET`.
  Rotation invalidates previous link and any cookie minted from it.
- Token travels only in recovery email URL (`?t=…`); site exchanges it on landing
  — sets cookie, strips parameter (`history.replaceState`) — so capability never
  rests in URL, browser history or script-readable storage.
- Order-scoped cookie authorizes that order code only, httpOnly, short-lived
  (hours; new exchange re-issues), not the checkout session, carries no basket
  or identity.
- No login or registration UI in order-page flows: registered-user rule lives in
  seam; linking guest orders to accounts at registration
  (`registerCustomerAccount`) is future work. Registered user's own orders open
  without a token.

- **Scenario: The placing session opens the order** — WHEN guest session that
  placed order opens `/orders/<code>` → full order view renders (its
  `placementSessionId` matches).
- **Scenario: Another device without the token** — WHEN visitor opens
  `/orders/<code>` in a session that did not place it → `customerOrder` returns
  `null`; page renders generic refusal view with recovery form.
- **Scenario: The emailed token** — WHEN buyer opens `/orders/<code>?t=<accessToken>`
  → site exchanges it for cookie, renders order, address bar loses token.
- **Scenario: A rotated token** — WHEN a newer recovery email rotated
  `accessToken` → older link returns `null`; refusal view renders.
- **Scenario: A registered user's own order** — WHEN registered customer opens
  own order → page renders without any token.
- **Scenario: A registered user and a stranger's code** — WHEN registered
  customer opens order whose customer is someone else → `customerOrder` returns
  `null`.

### The order view

`CustomerOrder` SHALL carry: order `code`, `state`, `currencyCode`, `createdAt`,
`paymentArrangement` (`full` or `deposit`), `outstandingAmount` (still owed — 0
when covered), `codRemainderAmount` (null for non-COD; courier-collected amount),
`totals` (subTotal, shipping, totalWithTax, depositAmount), `lines` (product
name, product slug when one exists, quantity, unit and line prices with tax,
one-line human-readable configuration summary), recorded `payments` (amount,
method, state, date), `delivery` (method, tracking URL when one exists, address),
`billing` address, `updates` feed (below), `paymentOptions` (below). Full details,
no PII masking — buyer reads own data.

`paymentOptions` is server authority: page renders exactly what it returns,
never invents options. Derived:

- `ArrangingPayment`, unpaid: `barion` + `bank-transfer` (HU only) for
  outstanding total — checkout semantics (full or deposit per arrangement).
- `ArrangingAdditionalPayment`: `barion` + `bank-transfer` (HU only) for deficit.
- `DepositPaid` (COD): `[]` — remainder collected at delivery.
- covered/settled: `[]`.

- **Scenario: The unpaid order's options** — WHEN HU order rests in
  `ArrangingPayment` with nothing paid → `paymentOptions` offers barion and
  bank-transfer for full total (or deposit per arrangement).
- **Scenario: The EUR order's options** — WHEN EUR order carries a deficit →
  `paymentOptions` offers barion only (bank transfer is HUF-only).
- **Scenario: Nothing owed** — WHEN order covered or settled →
  `paymentOptions` empty; no payment actions render.

### The /orders recovery flow

- `/orders` (English default; `/hu/orders`, `/sk/orders` per locale): form for
  buyer's email + order code, submitting
  `requestCustomerOrderLink(email, orderCode)`.
- Always shows same generic confirmation whatever matched — leaks nothing about
  existing orders.
- On match, backend emails order's buyer address capability link
  `{originDomain}{localePrefix}/orders/{code}?t={accessToken}` — prefix from
  order's language (`hu → /hu`, `sk → /sk`, English unprefixed), email in
  order's language.
- Each recovery email rotates token; only newest link works. Mutation sends at
  most one email per call; no rate specified.

- **Scenario: A matching email and code** — WHEN called with buyer's email and
  code of their placed order → returns `true`; capability-link email sent there;
  page shows generic confirmation.
- **Scenario: No match** — WHEN email and code match no placed order → still
  returns `true` with same confirmation; no email sent.
- **Scenario: Only the code is known** — WHEN someone submits an order code
  (printed on GLS label) with non-matching email → no email; response
  indistinguishable from match.

### The order page

- `/orders/<code>` (English default; `/hu/orders/<code>`, `/sk/orders/<code>`
  per locale) renders order view, showing per state:
  - always: code, state, placed date, currency, lines + configuration summaries,
    totals, recorded payments, delivery (tracking link when exists), billing
    address, outstanding amount, and on COD the remainder collected at delivery;
  - `ArrangingPayment`, unpaid: payment actions — Barion for outstanding amount
    (full or deposit per arrangement, checkout intent semantics) and on HU orders
    the switch to bank transfer (pending-order switch semantics); transfer-parked
    order shows transfer details with díjbekérő's number as reference;
  - `ArrangingAdditionalPayment`: deficit actions — Barion + (HU only) bank
    transfer (delta díjbekérő, transfer details once issued);
  - `DepositPaid` (COD): no payment actions; page names remainder courier
    collects;
  - covered/settled: no payment actions.
- Payment actions and status polling authorize via same access model as view:
  Barion intent, switch to transfer, status query accept order-scoped cookie
  beside existing paths (placing session, payment link's token).
- No cancellation or refund request actions — roadmap's customer order
  management follow-up covers them.

### The updates feed

- Page shows order's updates feed: dated entries with kind (`state`, `payment`,
  `modification`, `shipping`, `note`), coded `messageCode` worded per locale by
  site dictionaries (ADR 0015), optional message arguments, optional tracking
  link.
- Feed composes structured lifecycle events — state transitions, recorded
  payments, saved modifications (what changed, never owner's internal refusal
  reasons), GLS shipping/tracking (handed over, in transit, delivered) — and
  order's **public** notes.
- Private owner notes never leave dashboard; feed carries public ones only.

- **Scenario: The state timeline** — WHEN buyer opens page of a shipped order →
  feed shows state transitions and shipping entry with tracking link.
- **Scenario: A private note stays private** — WHEN owner leaves a private order
  note → feed shows nothing for it.

### Barion landing and polling

- Barion `RedirectUrl` lands on `/orders/<code>?paymentId=…` (origin buyer
  started from, [ADR 0021](../adr/0021-barion-payment-integration.md) §5
  multi-domain rule; locale prefix from order's language).
- While latest Barion attempt pending: status banner at top (Processing copy)
  polls shop API every ~3 s — browser never queries gateway (POSKey must not
  reach client).
- On resolution: confirmation on success (view re-reads settled state) or
  decline copy with payment actions available again on failure.
- Polling stops after ~5 min; page keeps last copy plus hint to check email or
  contact shop.
- Banner never blocks order details below it.

- **Scenario: The gateway return** — WHEN buyer returns from Barion to
  `/orders/<code>?paymentId=…` → status banner shows, polls, resolves with
  payment's verdict.
- **Scenario: Polling exhausts the budget** — WHEN attempt stays pending ~5 min
  → polling stops; banner keeps copy and adds hint.

### The /payment/confirmation thin redirect

- `/payment/confirmation` (unprefixed English + `en/`, `hu/`, `sk/` variants)
  is a thin redirect: reads query string (zod-validated), forwards to
  `/orders/<code>` preserving `paymentId` and `token`. Already-sent email links
  keep working; renders no confirmation UI.
- Query without order code forwards to `/orders`.
- Payment link's token keeps old power on order page: authorizes status banner
  and payment actions as it did confirmation page — full view still follows
  access model, so holder of only that token sees banner + actions, not order
  details.

- **Scenario: An already-sent email's payment link** — WHEN buyer opens
  `/payment/confirmation?orderCode=…&token=…` → redirect lands on
  `/orders/<code>` preserving query; page shows payment banner + actions.
- **Scenario: A bare order URL without a token** — WHEN stranger or another
  device opens `/orders/<code>` without token → generic refusal view offers
  recovery form.

### Email touchpoints

SHALL send:

- order capability link `{siteBase}{localePrefix}/orders/<code>?t=<token>` in
  **every** order confirmation email (Barion and bank transfer alike), in order's
  language, openable from any browser (exchanged for cookie on landing; `/orders`
  recovery rotates token and invalidates older links);
- "additional payment required" email when order enters
  `ArrangingAdditionalPayment` **from `Modifying`** (owner modification raised
  total): deficit, payment options, order link, in order's language;
- "COD remainder updated" email when order enters `DepositPaid` **from
  `Modifying`**: updated courier-collected remainder + order link, in order's
  language.

Automatic GLS settle-on-delivery hop
(`Shipped → Modifying → ArrangingAdditionalPayment`) SHALL NOT email: passes
`Modifying` by machine, buyer present at handover, not a modification update. A
deficit paid through page surfaces to owner as private order note — buyer-facing
confirmation is status banner + state in feed.

- **Scenario: The confirmation email carries the order link** — WHEN order
  confirmation email sent (any payment method) → links order page in order's
  language with capability token, openable from any browser.
- **Scenario: A raised order emails the buyer** — WHEN owner saves a raise on a
  paid order and it leaves `Modifying` into `ArrangingAdditionalPayment` → buyer
  gets additional-payment email with deficit + link.
- **Scenario: A raised COD order emails the buyer** — WHEN owner saves a raise on
  a `DepositPaid` order and it returns to `DepositPaid` → buyer gets
  COD-remainder-updated email.
- **Scenario: The machine hop emails nothing** — WHEN GLS settle-on-delivery leg
  moves order `Shipped → Modifying → ArrangingAdditionalPayment` → no
  additional-payment email.

### Additional payments

Lifecycle gates unchanged: leaving `Modifying` requires every modification
settled; `ArrangingAdditionalPayment` entered only while `paid < orderTotal`
([order-lifecycle spec](order-lifecycle.md)). Collection paths per state:

- **Unpaid (`ArrangingPayment`)**: increase needs no new machinery — next Barion
  intent charges updated total (or deposit); bank-transfer order's díjbekérő is
  withdrawn and re-issued for updated total (order-lifecycle spec). Page offers
  exactly checkout's two methods for outstanding amount.
- **Deficit (`ArrangingAdditionalPayment`)**: Barion starts new gateway payment
  for deficit (one attempt row per intent). On HU orders buyer can choose bank
  transfer: **delta díjbekérő** for deficit — unpaid, demand instrument's payment
  method, checkout's 8-day deadline, delivered by Számlázz.hu's own email.
  Issues once per deficit (further raise issues its own); withdrawal rule treats
  it like any open díjbekérő. Transfer money reconciles through Számlázz.hu IPN
  and sweep, which also act in `ArrangingAdditionalPayment`. EUR orders pay
  deficits by Barion only.
- **COD increase (`DepositPaid`)**: no online payment — increase joins remainder
  GLS courier collects; `Modifying → DepositPaid` exits without new payment;
  buyer emailed updated remainder.
- **Post-settlement increase**: when settlement document (számla or végszámla)
  exists, paid increase documented by **positive helyesbítő számla** referencing
  it, issued once per payment; original never re-issued.

- **Scenario: The deficit paid by card** — WHEN buyer pays deficit by Barion from
  order page and it settles → payment records; order settles; invoiced order's
  settlement document corrected by one positive helyesbítő.
- **Scenario: The deficit paid by transfer** — WHEN buyer switches HU order's
  deficit to bank transfer and it arrives → delta díjbekérő demanded it; IPN (or
  sweep) records payment; order settles.
- **Scenario: A raised COD order** — WHEN owner raises `DepositPaid` order's
  total → page offers no online payment; shows increased remainder; buyer
  emailed.
- **Scenario: A second raise** — WHEN already-raised, already-invoiced order is
  raised again and new deficit is paid → each paid increase has its own positive
  helyesbítő; none issued twice.
