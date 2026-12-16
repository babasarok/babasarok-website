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
transition graph — the custom process's transition lists are additive, never
replacements (Vendure concat-merges process transitions), so the default
graph's own exits (including `Modifying → ArrangingAdditionalPayment`) stay
available under their own guards. `Order.state` is a plain `String!` in both
APIs.

| From               | To                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ArrangingPayment` | + `DepositPaid`, `Modifying`                                                                                                               |
| `DepositPaid`      | `PaymentSettled`, `PartiallyShipped`, `Shipped`, `PartiallyDelivered`, `Delivered`, `Cancelled`, `Modifying`, `ArrangingAdditionalPayment` |
| `Shipped`          | + `Returned`                                                                                                                               |
| `Returned`         | `Cancelled`, `Shipped`, `Modifying`                                                                                                        |
| `Modifying`        | + `DepositPaid`, `Returned`, `ArrangingPayment` — those three only into the state the modification was entered from (the order's history)  |

- **Scenario: A modification returns to the deposit branch**
  - WHEN the owner opens a modification on a `DepositPaid` (or `Returned`)
    order and leaves it without an outstanding payment or refund
  - THEN the order returns to the state it came from; an order that entered
    the modification from another state cannot move into `DepositPaid` or
    `Returned` this way
- **Scenario: A modification opens on the unpaid order**
  - WHEN the owner opens a modification on a placed order still in
    `ArrangingPayment` (the Magyar Posta dummy's shipping-method switch,
    [magyar-posta spec](magyar-posta.md))
  - THEN the modification works, lowers the total without a refund while
    nothing is paid, and returns the order to `ArrangingPayment`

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
- **Barion full payment** — the gateway shows the order's lines (after every
  promotion) plus a shipping line in the order's language ("Szállítás" /
  "Shipping" / "Doprava"), summing to the charged total. Barion
  refuses an item without a description, so every line carries one: its
  configuration summary in the buyer's language (not the owner's Hungarian
  `configText`), or for a ready-made product without configuration
  the order reference ("A(z) #<order code> rendelés tétele" / "Item of order #<order code>").
- **The deposit leaves `ArrangingPayment`** — once a deposit-role payment is
  settled (whatever method recorded it), the order moves to `DepositPaid`.
  The payment-method-agnostic rule: a deposit recorded by the Barion
  callback, the IPN or the dashboard's `recordDepositPayment` behaves
  identically.
- **The dashboard's deposit recording** — the dashboard's manual-payment
  action records only the exact deficit, so the 6 000 Ft deposit has its own
  `recordDepositPayment(orderId, transactionId, skipInvoice)` admin mutation
  (the order-lifecycle plugin): it records the variant's deposit as a settled
  `bank-transfer` payment and moves the order to `DepositPaid`. It refuses
  non-deposit orders and orders that already left `ArrangingPayment`.
- **Skipping invoice issuance on manual payments** — both the dashboard's
  manual-payment dialog (`addManualPaymentToOrder` with
  `metadata: { skipInvoice: true }`) and `recordDepositPayment(..., skipInvoice: true)`
  allow recording a payment that was already invoiced outside Vendure: the
  invoicing job skips calling Számlázz.hu for that transition and records a
  private order note instead (no alert email, no `IssuedDocument` row).
- **The COD remainder's settle-on-delivery leg** — automatic, on the GLS
  delivery (GLS delivers a utánvét parcel only against the courier's
  collection; the [gls-labels spec](gls-labels.md)): from `Shipped` through
  the empty `Modifying` hop, or from `DepositPaid` directly,
  `ArrangingAdditionalPayment → the deficit as a settled cod-remainder
payment (the parcel number its transaction id) → PaymentSettled`, in one
  transaction, then `Delivered` with the fulfillment. The stock dashboard
  cannot walk this leg from `Shipped` (its Modify page offers no exit to
  `ArrangingAdditionalPayment` without a modification), so no owner action
  is part of it.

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
refusal (of a document, a stornó, a helyesbítő számla or a díjbekérő
deletion) is final — logged with the order code and error code, and the
owner gets a private order note and the Számlázz.hu alert email
(`szamlazz-flag`) carrying the Agent's reason — except the two the Agent
asks to retry in a few minutes (1, maintenance; 167, the test account's
limit), which retry spaced out (`SZAMLAZZ_RETRY_DELAY_SECONDS`, default
120 s × the attempt) and report only after the last attempt — and a committed fact
the document needs (the payments, the issued előlegszámla) that is not
readable yet gives back and retries inside that budget. Every document is
made out to the order's buyer: the billing address when one is entered (a
pickup order's only address), else the delivery address (the
order-submission spec's billing address).

Every document — díjbekérő, invoices, helyesbítő számla and stornó — is
issued as an e-számla (`<eszamla>true</eszamla>`), the form the ÁSZF's
Számlázás clause tells the buyer about; the Számlázz.hu notification email
is its delivery.

| Event                                                                                                                          | Document fired                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| transition into `DepositPaid`                                                                                                  | előlegszámla (paid, one "Előleg — …" line carrying the recorded deposit amount under the order's VAT mode, the deposit payment's method as `fizmod`: barion → Bankkártya, bank-transfer → Átutalás) |
| transition into `PaymentSettled` (the COD branch)                                                                              | végszámla (paid, `fizmod` Utánvét, the full order lines, paired to the issued előlegszámla's number)                                                                                                |
| transition into `PaymentSettled` (no issued előlegszámla)                                                                      | számla (paid, the settling payment's method as `fizmod`)                                                                                                                                            |
| a fresh Átutalás placement (the saved `paymentChoice`) or the buyer's bank-transfer switch on the pending order's payment page | díjbekérő (unpaid, the demand instrument's `fizmod`, deadline today + 8 days)                                                                                                                       |
| the buyer choosing bank transfer for a deficit (`ArrangingAdditionalPayment`, the order page)                                  | delta díjbekérő (unpaid, the deficit's amount, the demand instrument's `fizmod`, deadline today + 8 days)                                                                                           |

**The díjbekérő's withdrawal and re-issue:** once the order no longer owes its
díjbekérő — the order is cancelled, or it reaches `DepositPaid` /
`PaymentSettled` without any (non-failed) `bank-transfer` payment, e.g. the
buyer paid by card after switching to transfer — a `withdraw-dijbekero` job
deletes the open díjbekérő in Számlázz.hu by its number (the Agent's
díjbekérő delete; error 335, "already gone", counts as deleted), stamps the
IssuedDocument row's `withdrawnAt` and leaves the owner a private order
note. A díjbekérő a transfer paid is never deleted: it is the owner's
record of the pairing. When an unpaid (`ArrangingPayment`) order with an
open díjbekérő completes a modification (`Modifying → ArrangingPayment` with
a saved modification), a `reissue-dijbekero` job deletes the stale open
díjbekérő, stamps `withdrawnAt`, issues a fresh díjbekérő for the updated
total/arrangement (idempotency for `dijbekero` ignores withdrawn rows), and
re-sends the transfer-details email. An unknown payment method (`fizmod`)
during document issuance or refund correction records a private order note
and fires `SzamlazzFlagEvent` instead of silently aborting.

**The paid increase's correction:** a settlement document that already exists
(a számla or a végszámla) is never re-issued when the order is raised — the
(order code, kind) idempotency holds. When the increase's payment settles,
the invoicing plugin issues a **positive helyesbítő számla** referencing that
document (`helyesbitoszamla` + `helyesbitettSzamlaszam` = the referenced
document's number, one positive line for the increase under the order's VAT
mode, the same per-line arithmetic as its negative sibling), recorded as kind
`helyesbito`. Issuance is idempotent per settled payment (per modification
where the increase rides one): a repeated settle event or a re-enqueued job
issues nothing. A deficit paid by HU bank transfer first got the delta
díjbekérő as its demand; the paid díjbekérő stays, like any transfer-paid
one.

- **Scenario: A cancelled transfer order**
  - WHEN an order with an open díjbekérő is cancelled
  - THEN the díjbekérő is deleted in Számlázz.hu, the row records
    `withdrawnAt`, and the owner gets a private note
- **Scenario: Paid by card after the switch**
  - WHEN the buyer pays the abandoned gateway payment after switching to
    transfer
  - THEN the order settles and the díjbekérő is deleted
- **Scenario: Paid by transfer**
  - WHEN the transfer the díjbekérő demanded is recorded
  - THEN the díjbekérő stays

The settlement branch is the COD branch when an előlegszámla is issued for
the order; an order whose variant carries a deposit but has no előlegszámla
row yet gives back instead of silently issuing a számla without the pairing.
The dokument lines mirror the order: the product lines with their TaxLine
percents (a line with no rate stays at 0 — never an invented rate) plus a
shipping line when shipping is charged, so a számla/végszámla/díjbekérő
totals the order exactly as the gateway does. The document prefix
(`szamlaszamElotag`) is the environment's account's registered prefix —
`SZAMLAZZ_INVOICE_PREFIX` in production, `TEST_SZAMLAZZ_INVOICE_PREFIX`
elsewhere; Számlázz.hu does not let two accounts share one, and an Agent key
without its prefix stops the backend at boot. Every document sends
`order.code` as `rendelesSzam` and `szamlaKulsoAzon`.

The document's language (`szamlaNyelve`) is the order's own language: the
checkout's language recorded server-side at the placement transition (the
order's `languageCode` custom field, written from the request's language —
the site sends it on every shop-API call). Számlázz.hu words its own labels
in that language; whether its Hungarian labels appear alongside depends on
the account's default invoice template, which the request does not set.
Every line we send is worded in the document's language too: product lines
carry the variant's name in that language (falling back to the channel's
default language when the product has no translation), and the shipping,
deposit and refund-correction lines and the quantity unit come from a
per-language table (`plugins/invoicing/invoice-text.ts`). The payment method
(`fizmod`) and the buyer's country stay Hungarian. Orders placed before the
record (null) are Hungarian. The storno request carries no
language element — the voided document's language is inherent to it.

Invoice line amounts stay in the order's stored minor units until XML
serialization. HUF documents keep `penznem` = `Ft` and no exchange-rate
fields; a foreign-currency document uses the order's ISO currency code and
the Agent's automatic MNB rate (`arfolyamBank` without `arfolyam`). Each
serialized amount uses that currency's decimal digits. A queried document
names its currency the same way (`devizanem` `Ft` for HUF, the ISO code
otherwise); its major-unit amounts are converted back to minor units only
when that currency matches the order; a mismatch is rejected rather than
converted.
For rate-based lines, net is extracted from gross in minor units, unit net is
rounded over the quantity, and VAT absorbs the remaining rounding so gross
stays equal to the order line. Számlázz.hu documents error 260/263 as
`afaErtek = nettoErtek × afakulcs / 100` but publishes no tolerance for a
rounding difference; this remains a test-account question for both HUF and
foreign-currency lines ([rounding](https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/rounding),
[XML validation](https://docs.szamlazz.hu/hu/agent/generating_invoice/xml),
[error codes](https://docs.szamlazz.hu/hu/agent/basics/error-handling)).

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
- **The bank-transfer choice rides the order:** the submission's
  `setOrderCustomFields` saves the payment step's choice (`paymentChoice`),
  and both bank-transfer paths publish the same `OrderDemandChosenEvent`
  with the option's demand instrument — a fresh Átutalás placement (the
  placement transition reads the saved choice) and the pending order's
  bank-transfer switch alike. The díjbekérő therefore fires at placement,
  and Számlázz.hu delivers its email to the buyer.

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
- **Scenario: The fresh Átutalás placement issues the díjbekérő**
  - WHEN the buyer picks Átutalás at checkout and submits
  - THEN the saved choice fires the same unpaid díjbekérő — the order's
    lines on a full-prepay variant, the deposit line on a deferred one
- **Scenario: A repeated event never issues twice**
  - WHEN the same document event fires twice for one order
  - THEN one IssuedDocument row exists and the Agent received one request
- **Scenario: A Számlázz refusal is not a loop**
  - WHEN the Agent answers a request with an error
  - THEN the failure is logged with the order code and error code, the job
    settles, and no further attempt is made
  - AND the owner gets a private order note and the alert email with the
    Agent's reason
- **Scenario: Számlázz.hu asks to retry later**
  - WHEN the Agent answers error 1 or 167
  - THEN the job retries minutes apart within the 5-attempt budget, and the
    owner is told only if the last attempt is refused too
- **Scenario: A pickup order's invoice**
  - WHEN a pickup order (no delivery address) is paid
  - THEN its számla is made out to the billing address
- **Scenario: The document follows the order's language**
  - WHEN a document is issued for an order placed through the English or
    Slovak checkout
  - THEN the request carries `<szamlaNyelve>en</szamlaNyelve>` /
    `<szamlaNyelve>sk</szamlaNyelve>` — a Hungarian order's carries `hu`
- **Scenario: The document's lines follow the order's language**
  - WHEN a document is issued for a Slovak order whose product has a Slovak
    name
  - THEN its product line carries the Slovak name, its shipping line reads
    "Doprava" and its quantity unit "ks"
- **Scenario: Production without a key stays silent**
  - WHEN the invoicing config is off in production
  - THEN the plugin boots and no event enqueues a job
- **Scenario: A deficit's delta díjbekérő**
  - WHEN the buyer chooses bank transfer for an `ArrangingAdditionalPayment`
    deficit on a HU order
  - THEN an unpaid delta díjbekérő for the deficit is issued and
    Számlázz.hu delivers its email
- **Scenario: The paid increase corrects the invoice**
  - WHEN the buyer pays an invoiced order's deficit and the payment settles
  - THEN the original settlement document is not re-issued, and one positive
    helyesbítő számla referencing it is issued
- **Scenario: The increase's settlement event repeats**
  - WHEN the same settled increase fires the correction twice
  - THEN one IssuedDocument row exists and the Agent received one request

## The Barion reconciliation sweep

The callback is the fast path, never the sole source of truth: a Barion
callback that never arrives must not strand the payment. The worker's
scheduled `barion-reconcile` task (every 5 minutes,
[ADR 0021](../adr/0021-barion-payment-integration.md) §5) walks the
`BarionPayment` rows stuck in `Processing` older than 10 minutes (the
intent's `createdAt`) — plus the `Switched` rows of the last 2 hours (the
30-minute gateway window with a margin: an abandoned payment can still be
paid) — re-queries each payment's authoritative PaymentState v4 by its
paymentId, and converges DB row, recorded Payment and order state through the
same function the callback job runs (`reconcilePayment`).

- **Pacing:** at most 20 payments per run, one gateway re-query per payment
  per run, ~2 s between re-queries; the re-queries run strictly serialized.
  Barion's 429 rule (one PaymentState query per paymentId per 5 s) is held by
  the API client itself for the server-side callers (callback, refund,
  gateway-status polling): its pacing queue serializes a payment's state
  queries and waits the 5 s out. The sweep is worker-only and drops a
  rate-limited or failed re-query instead of waiting (the next run re-queries
  the row) — a cross-process 429 against the server's queries is possible and
  stays non-fatal there.
- **Worker-only:** the task is registered on the scheduler like the GLS poll
  (DefaultSchedulerStrategy), so exactly one process runs it even while the
  server and worker are both alive.
- **Idempotency:** only a row still awaiting a verdict (`Processing`, or
  `Switched` for a Succeeded payment) converges (a fresh re-read guards the
  race with the callback queue). This very payment already on the order (its
  Barion id is a Payment's `transactionId`) is a repeated callback: the row's
  verdict is all that changes. A re-queried state with no verdict yet
  (`Pending`) changes nothing, and the row is left for the next run.
- **Money the order does not take — the owner is told:** a Succeeded payment
  the order cannot take (the order is already covered or its deposit is
  recorded — the buyer paid twice — or it left the payable states, e.g.
  cancelled) records nothing; the row comes to rest as `Succeeded` (never
  re-queried again) and the owner gets a private order note and one email
  (`barion-alert`) with the amount and the Barion payment id, to refund in
  Barion. A card payment on a `Switched` row (the buyer switched to transfer,
  then paid the abandoned gateway tab) is recorded like any payment — the
  order settles — the díjbekérő is deleted (see the díjbekérő's withdrawal),
  and the owner is told, in case the transfer arrives too.

- **Scenario: A lost callback is caught by the sweep**
  - WHEN a `Processing` Barion payment is older than 10 minutes and the
    gateway answers Succeeded
  - THEN the order settles exactly as a callback would have settled it
    (Payment recorded, row `Succeeded`)
- **Scenario: The sweep never records twice**
  - WHEN the sweep (or a sweep racing a callback) runs over an already
    converged payment
  - THEN no second Payment is recorded; the row's verdict is all that changes
- **Scenario: The buyer paid twice**
  - WHEN a second gateway attempt succeeds after the order settled
  - THEN nothing more is recorded, the row rests as `Succeeded`, and the
    owner gets a note and an email to refund the payment in Barion
- **Scenario: Paid after the switch to transfer**
  - WHEN the buyer pays the abandoned gateway tab after switching to bank
    transfer
  - THEN the card payment is recorded and settles the order, and the owner
    is told the díjbekérő is deleted
- **Scenario: The gateway-cancelled payment is marked, not recorded**
  - WHEN the sweep re-queries a stranded payment and Barion answers
    Canceled/Failed or Expired
  - THEN the row carries the verdict, no Payment is recorded, and the order
    stays in `ArrangingPayment`
- **Scenario: A failed re-query is not a loop**
  - WHEN a sweep re-query is rate-limited (429) or fails
  - THEN the run logs it and moves on; the next scheduled run re-queries the
    row

## The GLS label's deposit guard

The `gls` fulfillment handler refuses the label for a deposit-bearing
afterpay order whose deposit is not yet recorded (the order still in
`ArrangingPayment`): without it the courier would collect the deposit too,
breaking the deposit-now, rest-at-handover promise. After the deposit, the
label's COD amount is the outstanding total (the remainder, subtracting
settled payments net of settled refunds). A raised `DepositPaid` order's
increase rides in that remainder — no online payment is taken, the courier
collects the updated amount (the
[customer-order-page spec](customer-order-page.md)).

- **Scenario: Label before the deposit**
  - WHEN the owner fulfills a `gls-utanvet` order still in `ArrangingPayment`
  - THEN the fulfillment is refused with the deposit named, nothing created
    at GLS
- **Scenario: Label after the deposit**
  - WHEN the deposit is recorded and the owner fulfills
  - THEN the label collects the remainder (total − deposit)

## Refunds and cancellations

Refunds are **always owner-authorized on the dashboard** — nothing
auto-refunds on cancellation (a customer-initiated cancellation arrives
through the owner, who authorizes full or partial refunds). Both prepaid
and COD orders (including COD deposits) are refundable at the owner's
discretion through Vendure's standard refund flow; the order page's
read-only "Visszatérítés" block (below the Payments card) shows the
refundable balance, pending refunds, and settlement reminders (nothing
auto-refunds, nothing auto-issues from the dashboard's readout).

Cancelling and refunding are separate owner acts. The order page's ⋯ menu
carries **"Rendelés törlése"** (offered while `Cancelled` is a next state):
after a confirmation it cancels every line and the shipping (Vendure's
`cancelOrder`; tracked stock is released) and moves no money — the owner
refunds afterwards in Vendure's "Visszatérítés és törlés" dialog (no line
selected, the amount set with "Override"). A refund alone never changes the
order's state.

Refunding **part of a set** goes through an order modification, not the
refund dialog: the dialog's line cancellation keeps the promotion
adjustments (the set discount stays on the remaining lines), while a
modification re-prices the order — a broken set loses its discount — and
asks for exactly the difference as the refund.

A modification that **lowers** the total owes back only what was paid
beyond the new total (never less than zero): a fully paid order refunds the
whole decrease as before, while a `DepositPaid` order whose new total still
covers the deposit needs no refund — the decrease comes off the unpaid
remainder the courier collects. When a down-modification on a `DepositPaid`
order leaves `totalCoveredByPayments(order) >= order.totalWithTax` (no COD
remainder left to collect), exiting `Modifying → DepositPaid` immediately
transitions the order `DepositPaid → PaymentSettled` and fires the
végszámla. When `paid < order.totalWithTax`, exiting `Modifying` into
`ArrangingAdditionalPayment` remains allowed even after prior modifications
so GLS delivery settlement (`Shipped → Modifying → ArrangingAdditionalPayment`)
completes normally. Vendure requires a refund for every decrease, so
`@vendure/core` (the OrderModifier, and the manual payment recording the
same way) and `@vendure/dashboard` (the modification preview's required
refund) carry pnpm patches for this, and Vendure's
`checkModificationPayments` is switched off in favour of the same
deposit-aware rule in the lifecycle order process.

A modification on an order with a **live GLS label** (a `gls` fulfillment
that is neither `Cancelled` nor `Delivered`) is refused at preview and save
alike until the owner cancels the GLS fulfillment first, so the parcel's
frozen COD amount cannot diverge from Vendure's order total.

- **Scenario: A deposit order's decrease within the remainder**
  - WHEN the owner removes items from a `DepositPaid` order and the new total
    still covers the paid deposit
  - THEN the preview requires no refund, the modification saves without one
    and the order returns to `DepositPaid`
- **Scenario: A decrease below the paid money**
  - WHEN the new total falls below what was paid
  - THEN the difference must be refunded, as for any fully paid order

A modification that **raises** the order's total is allowed: the increase
becomes a deficit the buyer settles on the order page (the
[customer-order-page spec](customer-order-page.md)). The exit decides how the
money is collected — a paid or invoiced order leaves `Modifying` into
`ArrangingAdditionalPayment` (Barion, or a delta díjbekérő on a HU bank
transfer; EUR orders Barion only), while a `DepositPaid` COD order returns to
`DepositPaid` without a new payment, the increase joining the remainder the
GLS courier collects. An increase settles only when it carries a payment;
the delivery-collected COD remainder is the one exception, mirroring the
decrease rule. Entering `ArrangingAdditionalPayment` stays allowed only while
`paid < order.totalWithTax`, and when the increase's payment settles against
a settlement document that already exists, a positive helyesbítő számla
references it (the document firing section). The GLS live-label refusal above
is unchanged — a raise after a label exists still waits for the fulfillment
to be cancelled first. The new total comes from Vendure's own dry run,
executed in a transaction that is always rolled back.

- **Scenario: A raise on an invoiced order**
  - WHEN the owner previews or saves a modification whose new total exceeds
    the order's current total on a `PaymentSettled` order
  - THEN the preview and the save accept the raise, and leaving `Modifying`
    into `ArrangingAdditionalPayment` is allowed with the deficit named
- **Scenario: A raise on a COD order**
  - WHEN the owner raises a `DepositPaid` order's total
  - THEN the order returns to `DepositPaid` with no payment recorded, and
    the GLS label collects the increased remainder

A modification that would **silently replace or drop** the order's shipping
method (because Vendure's shipping recalculation found the current method
ineligible — e.g. a COD order's subtotal dropped below its `orderMinimum` — and
fell back to the cheapest eligible method) is refused at the preview and at the
save alike, forcing the owner to either choose a new shipping method explicitly
or turn off shipping recalculation.

- **Scenario: A silent shipping-method swap is refused**
  - WHEN the owner previews or saves a modification without explicitly choosing
    a shipping method and shipping recalculation would change or remove the
    order's shipping method
  - THEN it is refused before anything is saved, and the order keeps its
    original shipping method

A modification or a draft-order edit prices the order with the dashboard's
active channel, so it is allowed only in the order's own storefront channel
(ADR 0022 decision 14). Every order is also visible from the default
channel, the admin superset (ADR 0025); a HU order is modified only with the
`hu` channel active, an EUR order only with the `eur` channel.

- **Scenario: An order is modified only in its own channel**
  - WHEN the owner previews or saves a modification, or edits a draft order,
    while the dashboard's active channel is not the order's storefront channel
  - THEN it is refused, naming the channel to switch to, and the order is
    unchanged

A **settled payment is never cancelled**: the payment process
(`backend/src/payment-state-process.ts`) closes Vendure's `Settled →
Cancelled`, so the dashboard offers no "Cancel payment" on it and
`cancelPayment` is refused. No handler of ours cancels at the gateway — the
cancellation would move no money, yet leave the order unpaid (a `Modifying`
order could not return to `PaymentSettled`) and the money unrefundable.
Settled money goes back only through a refund. Payments that are not yet
settled stay cancellable.

- **Scenario: A settled payment stays settled**
  - WHEN the owner tries to cancel a settled payment
  - THEN no cancellation is offered, `cancelPayment` is refused, and the
    payment and the order's state are unchanged

- **Scenario: Cancel first, refund after**
  - WHEN the owner cancels a paid order from the ⋯ menu
  - THEN the order is `Cancelled`, its payments are untouched, and the
    refund dialog stays available for the money

- **Scenario: Deposit refund rides the normal flow**
  - WHEN the owner refunds a COD deposit payment
  - THEN the Refund is created (Pending for a bank-transfer refund until the
    owner settles it; Settled immediately for a Barion refund)

### The settled refund's document follow-up

Money first, document second: the document job is enqueued **only from the
refund's settle** (`RefundStateTransitionEvent` → `Settled`, both the
Barion's synchronous settle inside `refundOrder` and the owner's
`settleRefund` on a bank-transfer refund), never from the refund's creation.
The `refund-document` job re-reads the refund, finds the settlement document
the refunded money rode in on (the issued végszámla once one exists, even
for a `role: "deposit"` payment — Számlázz.hu forbids stornóing a paired
előlegszámla; otherwise a `role: "deposit"` payment → the issued
előlegszámla, or the számla/végszámla) and issues:

| Refund vs. the document it corrects                                        | Document                                                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the refund covers the document                                             | **stornó** (`xmlszamlast`, `<tipus>SS</tipus>`, `<szamlaszam>` = the voided document's number), recorded as kind `storno` with the voided document's amount negated |
| partial                                                                    | **helyesbítő számla** (`helyesbitoszamla` +                                                                                                                         |
| `helyesbitettSzamlaszam` = the issued document's number) with one negative |
| line for the refunded amount under the order's VAT mode (the same per-line |
| arithmetic holds for the negated amounts), recorded as kind `helyesbito`   |

The COD deposit's kept money never fires a document: the gate blocked the
refund, and the előlegszámla stays valid. When a refund does settle against
a deposit payment (fulfillment not started — allowed), the előlegszámla
follows the same stornó/helyesbítő rule as any other settlement document.
Refunding a `cod-remainder` payment after delivery is an **accepted gap**:
made-to-order products do not carry standard post-delivery refund criteria,
so `"cod-remainder"` stays intentionally unmapped in `fizmodForMethod`; if a
refund ever settles against it, invoicing flags the order (private note +
`SzamlazzFlagEvent` alert email) for manual handling in Számlázz.hu.
Issuance is idempotent per refund: the IssuedDocument row carries the
refund's id (`refundId`), so a repeated settle event or re-enqueued job
issues nothing. A settlement document that has not appeared yet gives back
and retries inside the attempt budget (the same rule as the paired
végszámla); a Számlázz refusal is logged and not retried.

Barion refunds move the money through the handler's `createRefund` against
`POST /v2/Payment/Refund` (`POSKey`, `PaymentId`, per-transaction
`TransactionsToRefund` — full or partial, on `Succeeded` payments; the
wallet must hold the balance and card refunds can take up to 30 days to
reach the buyer). Refund verification counts `Refund`, `RefundToBankCard`,
and `RefundToBankAccount` transactions and subtracts `StornoUnSuccessful…`
reversals. Gateway I/O runs outside the `pessimistic_write` DB transaction;
if the post-refund state query cannot confirm the refund, the service
records what Barion reports and flags the order (private note +
`BarionAlertEvent` email) instead of throwing and rolling back. Bank-transfer
refunds are the owner's own outgoing transfer: the Refund row stays Pending
until her `settleRefund` records the money — the document follow-up then
applies identically.

- **Scenario: The full refund storno's the document**
  - WHEN a settled refund covers the settlement document it corrects
  - THEN a stornó is issued carrying the voided document's number, and one
    `storno` IssuedDocument row stamped with the refund's id exists
- **Scenario: The partial refund issues the helyesbítő**
  - WHEN a settled refund does not cover the document it corrects
  - THEN a helyesbítő számla is issued paired to the document's number with
    one negative line for the refunded amount
- **Scenario: One document per refund**
  - WHEN the same settled refund fires the follow-up twice
  - THEN the Agent received one request and one IssuedDocument row exists
- **Scenario: The kept deposit issues nothing**
  - WHEN the started order's deposit refund is refused by the gate
  - THEN no document job is enqueued and the előlegszámla stays valid
- **Scenario: The bank-transfer refund settles into the same flow**
  - WHEN the owner settles a Pending refund after sending the money back
  - THEN the document follow-up runs exactly as for a Barion refund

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

## The Számlázz.hu IPN and the reconciliation sweep

HUF bank-side money (prepaid transfers, deficit transfers, COD deposits via
transfer) reaches the backend through the Számlázz.hu IPN — the COD remainder
does not: GLS's
delivery records it (the settle-on-delivery leg above)
([ADR 0021](../adr/0021-barion-payment-integration.md) §5,
docs/szamlazz-api.md §6.1). The receiver is the fast path; the sweep is the
correctness mechanism — both act only on the **re-queried** document state
(`action-szamla_agent_xml`, never on the pushed amounts) and both converge
through the one `applyDocumentState` function.

The IPN payload has no currency field, and its amount fields are accepted only
as whole HUF units. A malformed or fractional amount is refused. An IPN
resolving to a non-HUF order is never reconciled: when the order's payments
cover the total it is discarded silently (a Barion-paid order's issued-paid
számla fires one for nothing — the callback already recorded the payment);
otherwise it leaves a private ORDER_NOTE saying to check the order by hand —
no email, no document query, no payment recorded. Bank transfer settles HUF
orders only, so bank-side money can reach a non-HUF order only through the
owner's manual documents.

### The receiver

`POST /payments/szamlazz/ipn/<token>` (the token is
`SZAMLAZZ_IPN_TOKEN` in production, `TEST_SZAMLAZZ_IPN_TOKEN` outside).
Trust: the URL token, Számlázz.hu's sender-IP allowlist
(`SZAMLAZZ_IPN_IP_HEADER` names the forwarded-IP header when the API sits
behind a proxy, else the socket IP; `SZAMLAZZ_IPN_IPS` overrides the
documented IP list) and the re-query. The receiver **always answers 200 on
processing failures** — any non-200 drops the IPN permanently and only
connection failures are retried by Számlázz.hu. A wrong or unset token is a
404 (an unset secret leaves the receiver inactive, accepting nothing), a
non-allowlisted sender is a 403. Correlation: the document number
(`szlahu_szamlaszam`) or the parent díjbekérő of an auto-issued invoice
(`szlahu_dijbekero_szama`) against our IssuedDocument rows, else the order
code (`szlahu_rendelesszam`).

### What a document state means (the routing)

| Fresh document (`<tipus>`)                                | Order state, coverage                                                                                         | Action                                                                                                                                                                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| végszámla (`VS`, issued paid at the GLS delivery)         | any                                                                                                           | nothing — the remainder was recorded at the delivery, the document carries no news; never a Payment, never a flag                                                                                                     |
| any, cumulative ≤ 0, deadline passed                      | `ArrangingPayment` or `ArrangingAdditionalPayment`                                                            | flag (unpaid deadline)                                                                                                                                                                                                |
| díjbekérő / számla / előlegszámla, deposit arrangement    | `ArrangingPayment`, cumulative ≥ the deposit                                                                  | record through `recordDepositPayment` (the shared payment-method-agnostic deposit recording) → `DepositPaid`; if cumulative > the deposit, record a private order note and fire `SzamlazzFlagEvent` naming the excess |
| díjbekérő / számla, deposit arrangement                   | `ArrangingPayment`, 0 < cumulative < the deposit                                                              | flag (partial transfer; the deposit branch cannot express a partial deposit)                                                                                                                                          |
| díjbekérő / számla (a deficit's delta díjbekérő included) | `ArrangingPayment` or `ArrangingAdditionalPayment`, cumulative > covered                                      | record the delta as a settled `bank-transfer` payment (clamped to the deficit; the excess logged) — a partial arrival holds the order, the next IPN or sweep adds the rest                                            |
| any                                                       | covered ≥ cumulative, or the order left the payable states (`ArrangingPayment`, `ArrangingAdditionalPayment`) | nothing (the idempotency guard: cumulative amounts overwrite, never add — duplicates collapse)                                                                                                                        |
| a document we didn't issue (no IssuedDocument row)        | the order is known                                                                                            | private ORDER_NOTE, no state change; an order we cannot name at all is logged only                                                                                                                                    |

A recorded full-prepay payment settles the order through the normal state
process (Vendure's payment process), which also fires the számla hook; a
recorded deposit moves the order to `DepositPaid` and fires the előlegszámla
hook. A recorded deficit payment in `ArrangingAdditionalPayment` settles the
order the same way — the számla hook fires nothing new for an already
invoiced order (the idempotency holds), and the paid increase's correction is
the positive helyesbítő (the document firing section). The deposit-arrangement
recording stays `ArrangingPayment`-only.

### The sweep

The worker runs the sweep on startup (documents whose paid state may have
changed while we were down) and on a low-frequency schedule
(`szamlazz-reconciliation-sweep`, every 6 hours, DefaultSchedulerStrategy
like the GLS poll). It walks the payment-relevant orders only — our DB is
the index, Számlázz.hu has no list endpoint — placed orders with
IssuedDocument rows still in `ArrangingPayment` or
`ArrangingAdditionalPayment`, re-queries each order's
newest document by order number and reconciles through
`applyDocumentState`. Pacing: at most 10 orders per run, one query per
order, ~2 s between queries, no in-run retries (the next run covers a
failure — Számlázz.hu's guidance bans loops).

- **Scenario: A lost IPN is caught by the sweep**
  - WHEN a díjbekérő's transfer was paired while the backend was down
  - THEN the sweep's re-query records the payment (and settles the order)
    exactly as the IPN would have
- **Scenario: A deadline-passed unpaid díjbekérő is flagged, not recorded**
  - WHEN the sweep re-queries a document whose deadline has passed with no
    payments on it
  - THEN the owner is noted and emailed once per document
- **Scenario: A duplicate IPN converges**
  - WHEN the same IPN (or its re-query) processes twice
  - THEN the covered total collapses it: no second Payment, no second
    document
- **Scenario: The receiver never answers non-200 on failure**
  - WHEN the re-query or the recording throws
  - THEN the route answers 200 and the failure is logged loudly; the sweep
    reconciles the missed state
- **Scenario: The receiver is inactive without a token**
  - WHEN no IPN token is configured
  - THEN the route answers 404 and no body, however crafted, is processed
