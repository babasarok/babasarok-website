# Order lifecycle

The placed order's state machine from placement to `Delivered`, including the
deposit branch's custom states ([ADR 0021](../adr/0021-barion-payment-integration.md)
§4). The default Vendure guards park a partially paid order in
`ArrangingPayment`, from which it cannot ship — the deposit branch has states
of its own, and the money path never branches on payment method: every
deposit (Barion callback, the Számlázz.hu IPN, the owner's dashboard action)
behaves identically.

## States and transitions

The custom `OrderProcess` adds two states to Vendure's default graph
(`backend/src/order-state-process.ts`); everything else is the default
transition graph. `Order.state` is a plain `String!` in both APIs.

| From               | To                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ArrangingPayment` | + `DepositPaid`                                                                                                                            |
| `DepositPaid`      | `PaymentSettled`, `PartiallyShipped`, `Shipped`, `PartiallyDelivered`, `Delivered`, `Cancelled`, `Modifying`, `ArrangingAdditionalPayment` |
| `Shipped`          | + `Returned`                                                                                                                               |
| `Returned`         | `Cancelled`, `Shipped`, `Modifying`                                                                                                        |

## The arrangement

The delivery variant carries the payment arrangement in its `deposit`
shipping-method custom field: `0` = full prepay, `> 0` = the deposit collected
at placement (the remainder at handover). It is the single source the
checkout copy, the Barion gateway request, the GLS label and the invoice
builder read; it is never hardcoded per consumer. The deposit never exceeds
the order's total (an order cheaper than the deposit is fully prepaid by its
deposit payment). `gls-utanvet` carries the 6 000 Ft deposit.

- **Scenario: The deposit's single source**
  - WHEN a deferred variant's order is priced, labeled or invoiced
  - THEN every consumer reads the deposit from the variant's `deposit` field,
    clamped to the order total — never from a constant

## Payment recording

- **Barion deposit payment** — a deferred variant's gateway payment charges
  the deposit alone; the gateway shows a single bare deposit line
  ("Előleg — Babasarok rendelés #<order code>"), no itemized order context.
  The intent row and the recorded Payment carry `role: "deposit"`.
- **The deposit leaves `ArrangingPayment`** — once a deposit-role payment is
  settled (whatever method recorded it), the order moves to `DepositPaid`.
  The payment-method-agnostic rule: a deposit recorded by the Barion
  callback, the IPN or the dashboard's `recordDepositPayment` behaves
  identically.
- **The dashboard's deposit recording** — the dashboard's manual-payment
  action records only the exact deficit, so the 6 000 Ft deposit has its own
  `recordDepositPayment(orderId)` admin mutation (the order-lifecycle
  plugin): it records the variant's deposit as a settled `bank-transfer`
  payment and moves the order to `DepositPaid`. It refuses non-deposit
  orders and orders that already left `ArrangingPayment`.
- **The COD remainder's settle-on-delivery leg** — from `Shipped` (or
  `DepositPaid` for an early recording):
  `ArrangingAdditionalPayment → addManualPaymentToOrder (the deficit) →
PaymentSettled`, the transition out being the owner's manual state change
  (the payment process deliberately leaves the order there).

- **Scenario: Deposit recorded, order proceeds**
  - WHEN a deposit-role payment settles on an order in `ArrangingPayment`
  - THEN the order is in `DepositPaid`, and fulfillment may proceed
- **Scenario: Deposit recording refused twice**
  - WHEN `recordDepositPayment` runs on an order already past
    `ArrangingPayment`
  - THEN it is refused with the order's state named
- **Scenario: Deposit refused on a full-prepay order**
  - WHEN `recordDepositPayment` runs on an order whose variant carries no
    deposit
  - THEN it is refused (nothing to record)

## Document firing

The Számlázz.hu documents are issued by the invoicing plugin on the payment
events ([ADR 0021](../adr/0021-barion-payment-integration.md) §6): the events
only enqueue an `issue-invoice` job, the job re-reads the order and issues
through the Számla Agent. The Agent is never called inline in an event handler
(the Barion callback has a 15 s ACK budget), retries are bounded (at most 5
attempts for the same request — Számlázz.hu's own guidance), a Számlázz
refusal is logged with the order code and error code, never retried, and a
committed fact the document needs (the payments, the issued előlegszámla)
that is not readable yet gives back and retries inside that budget.

| Event                                                                | Document fired                                                                                                                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| transition into `DepositPaid`                                        | előlegszámla (paid, one "Előleg — …" line carrying the recorded deposit amount at 27%, the deposit payment's method as `fizmod`: barion → Bankkártya, bank-transfer → Átutalás) |
| transition into `PaymentSettled` (the COD branch)                    | végszámla (paid, `fizmod` Utánvét, the full order lines, paired to the issued előlegszámla's number)                                                                            |
| transition into `PaymentSettled` (no issued előlegszámla)            | számla (paid, the settling payment's method as `fizmod`)                                                                                                                        |
| the buyer's bank-transfer switch on the pending order's payment page | díjbekérő (unpaid, the demand instrument's `fizmod`, deadline today + 8 days)                                                                                                   |

The settlement branch is the COD branch when an előlegszámla is issued for
the order; an order whose variant carries a deposit but has no előlegszámla
row yet gives back instead of silently issuing a számla without the pairing.
The dokument lines mirror the order: the product lines with their TaxLine
percents (a line with no rate stays at 0 — never an invented rate) plus a
shipping line when shipping is charged, so a számla/végszámla/díjbekérő
totals the order exactly as the gateway does. The document prefix is the
registered `BAB` szamlaszamElotag; every document sends `order.code` as
`rendelesSzam` and `szamlaKulsoAzon`.

- **Idempotency (two layers):** a (order code, kind) pair issues once — the
  job skips when an IssuedDocument row already exists, and the Agent's own
  `rendelesSzam` duplicate protection (errors 71/152, the one végszámla per
  előlegszámla rule) is the second layer.
- **Off mode:** without a configured Agent key the plugin boots with the
  in-process fake, so local dev and the integration suite still exercise the
  flow (documents land as fake-numbered rows). Production without a key
  fires nothing: a fired document there would be a fake row claiming a real
  Számlázz.hu number, and the Agent's later duplicate protection would refuse
  the real issuance.
- **The bank-transfer choice is visible server-side only on the switch:**
  the checkout's fresh bank-transfer placement sends no payment choice to
  the backend (the site's placement sequence ends at
  `transitionToArrangingPayment`), so the díjbekérő fires on the
  switch-pending-order event — the payment option's demand instrument rides
  the event. A fresh bank-transfer placement's díjbekérő stays manual until
  the site carries the choice server-side (site-cutover work, not this
  slice).

- **Scenario: Barion full payment issues the paid számla**
  - WHEN a full-prepay Barion payment confirms and the order settles
  - THEN a paid számla is issued with `fizmod` Bankkártya, its lines totaling
    the order
- **Scenario: The deposit issues the előlegszámla**
  - WHEN a deposit-role payment settles (Barion callback, IPN or the
    dashboard's `recordDepositPayment` alike)
  - THEN a paid előlegszámla is issued with one deposit line at the recorded
    deposit amount, `fizmod` from the deposit's payment method
- **Scenario: The COD remainder closes with the végszámla**
  - WHEN the remainder is recorded and the order moves into
    `PaymentSettled`
  - THEN a paid végszámla is issued for the full order, paired to the
    előlegszámla's number, `fizmod` Utánvét
- **Scenario: The bank-transfer switch issues the díjbekérő**
  - WHEN the buyer switches the pending order to bank transfer
  - THEN an unpaid díjbekérő is issued with the option's `fizmod` and an
    8-day deadline
- **Scenario: A repeated event never issues twice**
  - WHEN the same document event fires twice for one order
  - THEN one IssuedDocument row exists and the Agent received one request
- **Scenario: A Számlázz refusal is not a loop**
  - WHEN the Agent answers a request with an error
  - THEN the failure is logged with the order code and error code, the job
    settles, and no further attempt is made
- **Scenario: Production without a key stays silent**
  - WHEN the invoicing config is off in production
  - THEN the plugin boots and no event enqueues a job

## The GLS label's deposit guard

The `gls` fulfillment handler refuses the label for a deposit-bearing
afterpay order whose deposit is not yet recorded (the order still in
`ArrangingPayment`): without it the courier would collect the deposit too,
breaking the deposit-now, rest-at-handover promise. After the deposit, the
label's COD amount is the outstanding total (the remainder).

- **Scenario: Label before the deposit**
  - WHEN the owner fulfills a `gls-utanvet` order still in `ArrangingPayment`
  - THEN the fulfillment is refused with the deposit named, nothing created
    at GLS
- **Scenario: Label after the deposit**
  - WHEN the deposit is recorded and the owner fulfills
  - THEN the label collects the remainder (total − deposit)

## The fulfillment-started boundary

The order's `fulfillmentStartedAt` custom field (a datetime) marks when the
owner started making the product — her definition spans production and
shipping ("ready-made" means materials at hand). Vendure fulfillments are
created at shipping time and mark the wrong boundary, so the flag is ours.
The dashboard's order page carries the "Munkafolyamat" block with the
deposit recording and the fulfillment-start action; the first stamp wins
(later calls are no-ops). The refund policy (a later slice) reads this flag.

- **Scenario: The boundary stamped once**
  - WHEN the owner marks the fulfillment started twice
  - THEN the first timestamp stands

## Returned

The GLS status poll moves the order to `Returned` when the parcel is
**actually returned to sender** (GLS problem codes 23/40) — the state entry
is the flag; the automatic act stops there, no auto-cancel. The other
problem statuses (16 no cash, 17 refused, 20 address) never leave the
delivery path and stay owner-flagged as before. The owner's exits from
`Returned`: `Cancelled` (the deposit kept per the refund policy) or back
into the fulfillment path (`Shipped` after re-fulfillment).

- **Scenario: Parcel returned to sender**
  - WHEN GLS reports code 23 or 40 for a handed-over parcel of a `Shipped`
    order
  - THEN the order is in `Returned`, the owner is emailed and the order
    carries a private note as before
- **Scenario: Re-fulfillment after a return**
  - WHEN the owner cancels the returned fulfillment and hands over a new
    parcel
  - THEN the order moves `Returned → Shipped` with the new parcel
