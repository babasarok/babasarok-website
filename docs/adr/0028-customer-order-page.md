# ADR 0028: Customer order page — access, payment actions and the additional-payment model

- **Status:** proposed (2026-12-13; owner to accept)
- **Date:** 2026-12-13
- **Issue:** [#173](https://github.com/babasarok/babasarok-website/issues/173) ·
  the normative behavior lives in the
  [customer-order-page spec](../specs/customer-order-page.md)

## Context

After checkout closes, the buyer has no way back to the order. The only
customer-facing order surface today is `/payment/confirmation` — the Barion
`RedirectUrl` and the confirmation email's payment link — reachable only with
the placing session or the emailed HMAC token, and only for unpaid Barion
orders. A bank-transfer buyer gets nothing after the checkout success panel;
nobody sees status, updates or a tracking link; every question becomes a
phone call or email to the owner.

The same gap blocks [issue #173](https://github.com/babasarok/babasarok-website/issues/173):
`ModificationPriceGuardInterceptor` refuses every price-raising modification
("cancel with a full refund and order again") because the shop has no way to
collect an increase — Barion pays only a placed order's first payment, the
Számlázz.hu IPN and sweep reconcile only in `ArrangingPayment`, and no
document flow exists for a paid increase (the gap map, item D). The guard
can only lift once the increase has a collection path and a document path.

The roadmap's "Customer order management" follow-up (view + manage, with
cancellation/refund requests surfacing for owner authorization) stays
follow-up work: this decision ships the view and the payments. Requests stay
out.

### Premise correction — the transition was never excluded

**`Modifying → ArrangingAdditionalPayment` is already reachable, and has been
all along.** The earlier belief that `order-state-process.ts` "excluded" this
transition is wrong. The evidence, verified in the installed Vendure 3.8.3
source:

- `orderOptions.process` is a **list** of order processes
  (`backend/src/vendure-config.ts`: `configureDefaultOrderProcess(...)`
  followed by `lifecycleOrderProcess`).
- Vendure merges each process's transitions by **concat**
  (`dist/common/finite-state-machine/merge-transition-definitions.js`):
  custom `to` arrays are appended onto the default's, never replacing them
  unless a transition explicitly sets `mergeStrategy: "replace"` — which
  ours never does.
- The default process's `Modifying.to` already carries
  `ArrangingAdditionalPayment` (beside `PaymentAuthorized`, `PaymentSettled`
  and the shipping states — `dist/config/order/default-order-process.js`).
- The custom `lifecycleOrderProcess`'s `Modifying.to` list
  (`DepositPaid`, `Returned`, `ArrangingPayment`) is **additive**; its guard
  restricts only those three return states to the state the modification was
  entered from (`MODIFYING_RETURN_STATES`). Any other target — including
  `ArrangingAdditionalPayment` — goes through the settlement gate only
  (`modificationExitRefusal`), which allows it whenever `paid < orderTotal`.

The working GLS flow `Shipped → Modifying → ArrangingAdditionalPayment →
PaymentSettled` proves the path live. **Do not "fix" the state machine
again:** adding the transition to the custom process's `Modifying.to` is
harmless but unnecessary; removing the return-state guard would be a
regression; the transition list in the doc header is a summary of _additions_,
not the merged graph.

### Ground truth for the guard lift

- **The settlement gate holds:** leaving `Modifying` requires every
  modification settled (`modificationExitRefusal`) — an increase settles only
  when it carries a payment, a decrease settles without a refund while
  `paid <= orderTotal`. Entering `ArrangingAdditionalPayment` is allowed only
  while `paid < orderTotal` (Vendure's own `checkModificationPayments` is
  switched off in favour of this rule).
- **The deficit payment recording exists for `ArrangingPayment` only:**
  Barion intents require `state === "ArrangingPayment"`; the Számlázz.hu IPN
  receiver and reconciliation sweep act only in `ArrangingPayment`;
  `barionSettlePlan` refuses recording outside it. These are the seams the
  additional-payment model extends.
- **No document covers a paid increase:** the IssuedDocument dedupe
  (`orderCode`, `kind`) blocks any second `szamla`/`vegszámla`, and the
  helyesbítő builder knows only negative corrections (refunds). The Agent
  itself supports the positive correction
  (`<helyesbitoszamla>true</helyesbitoszamla>` +
  `<helyesbitettSzamlaszam>`) — the XML builder already builds it for
  refunds.
- **COD is delivery-collected:** GLS delivers a utánvét parcel only against
  the courier's collection; the label's COD amount is the outstanding total
  (subtracting settled payments net of settled refunds). A raised COD order's
  increase therefore rides the remainder with no online payment at all.
- **Emails:** no handler exists for modifications or additional payments; the
  confirmation email already carries a payment link for Barion orders only.

## What matters (ranked)

1. **A buyer can always get back to their order** — one page, one URL, linked
   from every confirmation email, recoverable from any device.
2. **No unauthorized access to order data** — one server seam decides
   everything; unknown, unauthorized and revoked are indistinguishable; the
   capability token is per-order, rotatable and never guessable (the order
   code alone opens nothing — it is printed on the GLS label).
3. **Money stays correct** — an increase can never rest silently unpaid: the
   settlement gate decides which exits are possible, and the payment surface
   collects the deficit in every state a deficit can exist.
4. **Documents stay correct** — every money movement gets its matching
   Számlázz.hu document (the delta díjbekérő as demand, the positive
   helyesbítő as correction) with the same idempotency discipline as every
   other document.
5. **Minimal product surface now** — no login or registration UI; the seam is
   account-ready without forcing the account product; cancellation/refund
   requests stay roadmap follow-ups.
6. **Owner load stays flat** — automation flags and notes, the owner decides;
   no new owner rituals beyond what exists.

## Options

- **A. Per-order capability token + server seam; the order page absorbs the
  confirmation page (chosen).** The order gains a nullable internal
  `accessToken` (random, rotatable, independent of `TOKEN_SECRET`); one
  `canAccessCustomerOrder` seam authorizes reads and actions; the URL token
  exchanges for a short-lived order-scoped cookie; `/orders` recovers by
  email + code with a generic response. `/orders/<code>` hosts the details,
  the updates feed and the payment actions for `ArrangingPayment` and
  `ArrangingAdditionalPayment` alike; Barion lands there.
- **B. Login/register now, account-scoped orders.** Rejected: checkout is
  guest-based (`registerCustomerAccount` is unused) and forcing the account
  product delays the value it was meant to unlock. The seam carries the
  registered-user rule, so accounts slot in later without rework.
- **C. Stateless signed URLs (HMAC, like the payment link).** Rejected for
  the order capability: a signed URL cannot be revoked, its expiry is a lie
  (an old signed link keeps working forever), and every new purpose needs a
  new signing scheme. The stored random token is rotatable (a recovery email
  kills the old link), revocable, per-order and independent of
  `TOKEN_SECRET`. The HMAC payment-link token keeps its existing, narrower
  power (payment banner and actions) unchanged.
- **D. Extend `/payment/confirmation` instead of a real order page.**
  Rejected: it is a payment-state page — a status banner and two buttons.
  Duplicating the order view there doubles the surface and the polling logic;
  the order page needs the updates feed, notes, delivery and tracking —
  things a payment page must not grow into.
- **E. Do nothing / not now.** The guard stays; every increase is "cancel
  with a full refund, order again"; buyers phone the shop for status; the
  roadmap follow-up stays blocked. Fails #173 outright and leaves the owner
  absorbing all post-order communication by hand.

## Decision

1. **The access model — one server seam** (`canAccessCustomerOrder`),
   authorizing in order: the order-scoped session cookie for that code, a
   matching `accessToken` argument, a matching `placementSessionId` on the
   session, the registered-user rule. `customerOrder` returns `null` when
   unauthorized — never throws, never distinguishes why. The order gains the
   nullable internal `accessToken` custom field: random, generated on first
   use, rotatable; rotation invalidates the old link and any cookie minted
   from it. The recovery page (`/orders`) takes email + code, always answers
   generically, and emails the capability link on a match. **No login or
   register UI ships** — `registerCustomerAccount` linkage is future work.

   **Token-exchange cookie shape:** one cookie per order, its name embedding
   the order code; httpOnly + Secure + SameSite=Lax; hours-scale TTL (at most
   24 h); the value is bound to the order's current `accessToken`, so
   rotating the token invalidates outstanding cookies together with the old
   links. The cookie authorizes that one order code only — a leaked cookie
   cannot read other orders — and never carries basket or identity.

2. **The order page absorbs the payment confirmation page.** `/orders/<code>`
   renders the full view (no PII masking), the updates feed (state timeline,
   payments, modifications, GLS shipping/tracking + **public** notes —
   private owner notes never leave the dashboard) and the payment options the
   server derives per state. Barion's `RedirectUrl` lands on
   `/orders/<code>?paymentId=…`; a status banner polls while the attempt is
   pending. `/payment/confirmation` stays as a thin redirect so already-sent
   emails keep working; the payment link's HMAC token keeps authorizing the
   banner and actions (its old power), not the full view.

3. **The additional-payment model** — the price-increase guard lifts
   (preview and save):
   - **Deficit methods:** Barion and HU bank transfer; EUR orders Barion only
     (the channel rule stands — bank transfer settles HUF orders only).
   - **Bank-transfer deficit → delta díjbekérő:** the demand instrument
     (ADR 0021 §6's seam — a díjbekérő exists iff the option is not
     self-demanding), unpaid, the checkout's 8-day deadline, issued once per
     deficit; Számlázz.hu delivers its email. The Számlázz.hu IPN and the
     reconciliation sweep extend to `ArrangingAdditionalPayment` through the
     same `applyDocumentState` convergence.
   - **Post-settlement increases → positive helyesbítő számla:** when the
     order's settlement document exists and the increase's payment settles,
     a positive helyesbítő referencing that document is issued — idempotent
     per settled payment (per modification where the increase rides one).
     The original document is never re-issued: the `(orderCode, kind)` dedupe
     holds, the correction is the second document.
   - **`DepositPaid` (COD) increases:** no online payment — the increase
     joins the remainder the GLS courier collects; `Modifying → DepositPaid`
     exits without a new payment; the buyer is emailed the updated remainder.
     The settlement gate treats such an increase as settled (the
     delivery-collected remainder is the money path), mirroring the decrease
     rule.
   - **Unpaid-order increases:** existing behavior already handles them once
     the guard lifts — the next Barion intent charges the updated
     total/deposit; a bank-transfer order's díjbekérő is withdrawn and
     re-issued. Verify, don't rebuild.

   **Why the guard lift is safe now:** the two halves the refusal cited both
   exist. (a) _Collection:_ the customer payment surface — the order page's
   `paymentOptions` and payment actions for `ArrangingAdditionalPayment` —
   collects the deficit (Barion intent per attempt; delta díjbekérő + the
   extended IPN/sweep for transfer), and the COD path needs no online
   payment at all. (b) _Gate:_ the settlement gate still forbids resting
   unpaid — leaving `Modifying` requires every modification settled (an
   increase only with a payment, except the delivery-collected COD
   remainder), and `ArrangingAdditionalPayment` is entered only while
   `paid < orderTotal`. The documents exist too (delta díjbekérő, positive
   helyesbítő). The GLS live-label refusal is **unchanged** — a modification
   after a live GLS fulfillment still waits for the label to be cancelled
   first, so a frozen parcel's COD amount cannot diverge from the order
   total.

4. **Emails:** the order page link rides **every** confirmation email
   (Barion and bank transfer alike, plain, no token). The two modification
   emails — additional payment required (`→ ArrangingAdditionalPayment`) and
   COD remainder updated (`→ DepositPaid`) — fire only on transitions **from
   `Modifying`** caused by an owner modification: the automatic GLS
   settle-on-delivery hop (`Shipped → Modifying → ArrangingAdditionalPayment`)
   must not email — the buyer is at the handover. Deficit payments surface to
   the owner as a private order note.

## Rollout plan

- **Migration:** one migration adds the Order `accessToken` custom field
  (nullable, internal) — the existing one-shot `migrate` container runs it
  before the server boots; no data backfill (tokens generate on first use, so
  existing orders need nothing).
- **No feature flag.** The seam, the page, the guard lift, the Barion/IPN
  extensions and the emails ship together in one PR: the behavior is only
  coherent as a whole — a lifted guard without the collection path would
  strand deficits; the page without the guard is a read-only view. The PR
  reviews all slices at once; the integrator reconciles the pinned shop-API
  contract.
- **Emails land in the same PR** (the confirmation link + the two
  modification emails); the thin redirect keeps already-sent confirmation
  emails' links working through and after the cutover.
- **Post-merge bookkeeping:** the integrator updates the gap map's #173 rows
  and the roadmap follow-up line (this decision ships the view + payments;
  cancellation/refund requests remain follow-up).
- **Nothing to configure:** the delta díjbekérő reuses the account's
  registered prefix, deadline rule and IPN receiver; the cookie needs no
  secret (it binds to the stored token).

## Consequences

- The order code alone opens nothing (it is printed on the GLS label);
  email + code or a token is required — the recovery email is the
  capability's only delivery channel.
- `?t=` tokens live in email bodies and the address bar only until exchanged:
  the cookie is httpOnly and the URL is stripped on landing.
- The EUR channel's deficits are Barion-only until the Számlázz.hu pipeline
  reads cents (#176 unchanged).
- The confirmation page's buyer-facing behavior (statuses, retry,
  switch-to-transfer) moves to the order page; its old URL and the old HMAC
  tokens keep working through the thin redirect — no email breakage.
- Cancellation/refund requests on the page remain the roadmap's follow-up;
  the seam and the page are their substrate.
