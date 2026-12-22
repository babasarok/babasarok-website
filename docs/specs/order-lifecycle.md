# Order lifecycle

Placed order's state machine from placement to `Delivered`, including deposit
branch's custom states
([ADR 0021](../adr/0021-barion-payment-integration.md) §4). Default Vendure
guards park partially paid order in `ArrangingPayment` (cannot ship) — deposit
branch has own states; money path never branches on payment method: every
deposit (Barion callback, Számlázz.hu IPN, owner's dashboard action) behaves
identically.

## States and transitions

Custom `OrderProcess` adds two states to Vendure default graph
(`backend/src/order-state-process.ts`); everything else default graph — custom
transition lists additive, never replacements (Vendure concat-merges), so default
exits (incl. `Modifying → ArrangingAdditionalPayment`) stay available under own
guards. `Order.state` is plain `String!` in both APIs.

| From               | To                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ArrangingPayment` | + `DepositPaid`, `Modifying`                                                                                                               |
| `DepositPaid`      | `PaymentSettled`, `PartiallyShipped`, `Shipped`, `PartiallyDelivered`, `Delivered`, `Cancelled`, `Modifying`, `ArrangingAdditionalPayment` |
| `Shipped`          | + `Returned`                                                                                                                               |
| `Returned`         | `Cancelled`, `Shipped`, `Modifying`                                                                                                        |
| `Modifying`        | + `DepositPaid`, `Returned`, `ArrangingPayment` — those three only into state modification was entered from (order history)                |

- **Scenario: A modification returns to the deposit branch** — WHEN owner opens
  modification on `DepositPaid` (or `Returned`) order and leaves it with no
  outstanding payment/refund → order returns to entry state; order entered from
  another state cannot move into `DepositPaid`/`Returned` this way.
- **Scenario: A modification opens on the unpaid order** — WHEN owner opens
  modification on placed order still in `ArrangingPayment` (Magyar Posta dummy's
  shipping-method switch, [magyar-posta spec](magyar-posta.md)) → works; lowers
  total without refund while nothing paid; returns order to `ArrangingPayment`.

## The arrangement

- Delivery variant carries payment arrangement in `deposit` shipping-method
  custom field: `0` = full prepay, `> 0` = deposit collected at placement
  (remainder at handover).
- Single source for checkout copy, Barion gateway request, GLS label, invoice
  builder — never hardcoded per consumer.
- Deposit never exceeds order total (order cheaper than deposit fully prepaid by
  it). `gls-utanvet` carries 6 000 Ft deposit.

- **Scenario: The deposit's single source** — WHEN deferred variant's order
  priced, labeled or invoiced → every consumer reads deposit from variant's
  `deposit` field, clamped to order total — never a constant.

## Payment recording

- **Barion deposit payment** — deferred variant's gateway payment charges deposit
  alone; gateway shows one bare deposit line ("Előleg — Babasarok rendelés #<order code>"), no itemized context. Intent row + recorded Payment carry
  `role: "deposit"`.
- **Barion full payment** — gateway shows order lines (after every promotion) +
  shipping line in order's language ("Szállítás"/"Shipping"/"Doprava"), summing
  to charged total. Barion refuses item without description, so every line
  carries one: configuration summary in buyer's language (not owner's Hungarian
  `configText`), or for ready-made product without configuration the order
  reference ("A(z) #<order code> rendelése tétele"/"Item of order #<order code>").
- **Deposit leaves `ArrangingPayment`** — once deposit-role payment settles
  (whatever method recorded it), order moves to `DepositPaid`. Deposit recorded by
  Barion callback, IPN or dashboard `recordDepositPayment` behaves identically.
- **Dashboard deposit recording** — dashboard manual-payment action records only
  exact deficit, so 6 000 Ft deposit has own
  `recordDepositPayment(orderId, transactionId, skipInvoice)` admin mutation
  (order-lifecycle plugin): records variant's deposit as settled `bank-transfer`
  payment, moves order to `DepositPaid`. Refuses non-deposit orders and orders
  already past `ArrangingPayment`.
- **Skipping invoice issuance on manual payments** — dashboard manual-payment
  dialog (`addManualPaymentToOrder` with `metadata: { skipInvoice: true }`) and
  `recordDepositPayment(..., skipInvoice: true)` record payment already invoiced
  outside Vendure: invoicing job skips Számlázz.hu for that transition, records
  private order note instead (no alert email, no `IssuedDocument` row).
- **COD remainder's settle-on-delivery leg** — automatic on GLS delivery (GLS
  delivers utánvét only against courier collection;
  [gls-labels spec](gls-labels.md)): from `Shipped` through empty `Modifying` hop,
  or `DepositPaid` directly,
  `ArrangingAdditionalPayment → deficit as settled cod-remainder payment (parcel number as transaction id) → PaymentSettled`,
  in one transaction, then
  `Delivered` with fulfillment. Stock dashboard cannot walk this leg from
  `Shipped` (Modify page offers no exit to `ArrangingAdditionalPayment` without
  modification), so no owner action is part of it.

- **Scenario: Deposit recorded, order proceeds** — WHEN deposit-role payment
  settles on order in `ArrangingPayment` → order in `DepositPaid`; fulfillment may
  proceed.
- **Scenario: Deposit recording refused twice** — WHEN `recordDepositPayment`
  runs on order past `ArrangingPayment` → refused naming order state.
- **Scenario: Deposit refused on a full-prepay order** — WHEN
  `recordDepositPayment` runs on order whose variant carries no deposit →
  refused (nothing to record).

## Document firing

- Számlázz.hu documents issued by invoicing plugin on payment events
  ([ADR 0021](../adr/0021-barion-payment-integration.md) §6): events only enqueue
  `issue-invoice` job; job re-reads order and issues through Számla Agent.
- Agent never called inline in event handler (Barion callback has 15 s ACK
  budget); retries bounded (≤5 attempts per request — Számlázz.hu guidance).
- Számlázz refusal (document, stornó, helyesbítő számla or díjbekérő deletion) is
  final — logged with order code + error code; owner gets private order note +
  Számlázz.hu alert email (`szamlazz-flag`) with Agent reason — except two
  retry-later errors (1 maintenance; 167 test account limit), retried spaced out
  (`SZAMLAZZ_RETRY_DELAY_SECONDS`, default 120 s × attempt) and reported only
  after last attempt.
- Committed fact document needs (payments, issued előlegszámla) not yet readable
  → gives back and retries within budget.
- Every document made out to order's buyer: billing address when entered (pickup
  order's only address), else delivery address (order-submission spec).
- Every document (díjbekérő, invoices, helyesbítő számla, stornó) is e-számla
  (`<eszamla>true</eszamla>`), as ÁSZF Számlázás clause tells buyer; Számlázz.hu
  notification email is its delivery.

| Event                                                                                                              | Document fired                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| transition into `DepositPaid`                                                                                      | előlegszámla (paid, one "Előleg — …" line carrying recorded deposit amount under order's VAT mode, deposit payment's method as `fizmod`: barion → Bankkártya, bank-transfer → Átutalás) |
| transition into `PaymentSettled` (COD branch)                                                                      | végszámla (paid, `fizmod` Utánvét, full order lines, paired to issued előlegszámla's number)                                                                                            |
| transition into `PaymentSettled` (no issued előlegszámla)                                                          | számla (paid, settling payment's method as `fizmod`)                                                                                                                                    |
| a fresh Átutalás placement (saved `paymentChoice`) or buyer's bank-transfer switch on pending order's payment page | díjbekérő (unpaid, demand instrument's `fizmod`, deadline today + 8 days)                                                                                                               |
| buyer choosing bank transfer for deficit (`ArrangingAdditionalPayment`, order page)                                | delta díjbekérő (unpaid, deficit amount, demand instrument's `fizmod`, deadline today + 8 days)                                                                                         |

**Díjbekérő withdrawal and re-issue:** once order no longer owes its díjbekérő —
cancelled, or reaches `DepositPaid`/`PaymentSettled` with no non-failed
`bank-transfer` payment (e.g. buyer paid by card after switching) —
`withdraw-dijbekero` job deletes open díjbekérő in Számlázz.hu by number (Agent
díjbekérő delete; error 335 "already gone" counts deleted), stamps
IssuedDocument row `withdrawnAt`, leaves owner private order note. Díjbekérő paid
by transfer never deleted (owner's pairing record). When unpaid
(`ArrangingPayment`) order with open díjbekérő completes modification
(`Modifying → ArrangingPayment` with saved modification), `reissue-dijbekero`
job deletes stale open díjbekérő, stamps `withdrawnAt`, issues fresh one for
updated total/arrangement (idempotency for `dijbekero` ignores withdrawn rows),
re-sends transfer-details email. Unknown payment method (`fizmod`) during
issuance/refund correction records private order note + fires `SzamlazzFlagEvent`
instead of silently aborting.

**Paid increase's correction:** existing settlement document (számla/végszámla)
never re-issued on raise — (order code, kind) idempotency holds. When increase's
payment settles, plugin issues **positive helyesbítő számla** referencing that
document (`helyesbitoszamla` + `helyesbitettSzamlaszam` = referenced document
number; one positive line for increase under order's VAT mode; same per-line
arithmetic as negative sibling), recorded as kind `helyesbito`. Idempotent per
settled payment (per modification where increase rides one): repeated settle
event/re-enqueued job issues nothing. Deficit paid by HU bank transfer first got
delta díjbekérő as demand; paid díjbekérő stays, like any transfer-paid one.

- **Scenario: A cancelled transfer order** — WHEN order with open díjbekérő
  cancelled → díjbekérő deleted in Számlázz.hu; row records `withdrawnAt`; owner
  gets private note.
- **Scenario: Paid by card after the switch** — WHEN buyer pays abandoned gateway
  payment after switching to transfer → order settles; díjbekérő deleted.
- **Scenario: Paid by transfer** — WHEN transfer díjbekérő demanded recorded →
  díjbekérő stays.

Settlement branch is COD branch when előlegszámla issued for order; order whose
variant carries deposit but has no előlegszámla row yet gives back instead of
issuing számla without pairing. Document lines mirror order: product lines with
TaxLine percents (no rate stays 0 — never invented rate) + shipping line when
shipping charged, so számla/végszámla/díjbekérő totals match gateway. Document
prefix (`szamlaszamElotag`) = environment account's registered prefix —
`SZAMLAZZ_INVOICE_PREFIX` production, `TEST_SZAMLAZZ_INVOICE_PREFIX` elsewhere;
Számlázz.hu forbids sharing one; Agent key without prefix stops backend at boot.
Every document sends `order.code` as `rendelesSzam` + `szamlaKulsoAzon`.

Document language (`szamlaNyelve`) = order's own: checkout language recorded
server-side at placement (order's `languageCode` custom field, from request
language — site sends it on every shop-API call). Számlázz.hu words own labels in
that language; whether Hungarian labels appear alongside depends on account's
default template (request does not set it). Every line sent also worded in
document language: product lines carry variant's name in that language (fallback:
channel default language when untranslated); shipping/deposit/refund-correction
lines + quantity unit come from per-language table
(`plugins/invoicing/invoice-text.ts`). Payment method (`fizmod`) and buyer's
country stay Hungarian. Orders placed before record (null) Hungarian. Storno
request carries no language element — voided document's language is inherent.

Invoice line amounts stay in order's stored minor units until XML serialization.
HUF documents keep `penznem` = `Ft`, no exchange-rate fields; foreign-currency
document uses order's ISO currency code + Agent automatic MNB rate (`arfolyamBank`
without `arfolyam`). Each serialized amount uses currency's decimal digits.
Queried document names currency same way (`devizanem` `Ft` for HUF, ISO otherwise);
major-unit amounts convert back to minor units only when currency matches order;
mismatch rejected, not converted. Rate-based lines: net extracted from gross in
minor units, unit net rounded over quantity, VAT absorbs remaining rounding so
gross equals order line. Számlázz.hu documents error 260/263 as
`afaErtek = nettoErtek × afakulcs / 100` but publishes no rounding tolerance;
remains test-account question for HUF + foreign-currency lines
([rounding](https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/rounding),
[XML validation](https://docs.szamlazz.hu/hu/agent/generating_invoice/xml),
[error codes](https://docs.szamlazz.hu/hu/agent/basics/error-handling)).

- **Idempotency (two layers):** (order code, kind) pair issues once — job skips
  when IssuedDocument row exists; Agent's own `rendelesSzam` duplicate protection
  (errors 71/152, one végszámla per előlegszámla rule) second layer.
- **Off mode:** without Agent key plugin boots with in-process fake, so local dev +
  integration suite exercise flow (documents land as fake-numbered rows).
  Production without key fires nothing: fired document would be fake row claiming
  real Számlázz.hu number; Agent duplicate protection would refuse real issuance.
- **Bank-transfer choice rides order:** submission's `setOrderCustomFields` saves
  payment step choice (`paymentChoice`); both bank-transfer paths publish same
  `OrderDemandChosenEvent` with option's demand instrument — fresh Átutalás
  placement (placement transition reads saved choice) and pending order's
  bank-transfer switch. Díjbekérő fires at placement; Számlázz.hu emails buyer.

- **Scenario: Barion full payment issues the paid számla** — WHEN full-prepay
  Barion payment confirms and order settles → paid számla issued with `fizmod`
  Bankkártya; lines total order.
- **Scenario: The deposit issues the előlegszámla** — WHEN deposit-role payment
  settles (Barion callback, IPN or `recordDepositPayment`) → paid előlegszámla
  with one deposit line at recorded deposit amount; `fizmod` from deposit payment
  method.
- **Scenario: The COD remainder closes with the végszámla** — WHEN remainder
  recorded and order moves into `PaymentSettled` → paid végszámla for full order,
  paired to előlegszámla number; `fizmod` Utánvét.
- **Scenario: The bank-transfer switch issues the díjbekérő** — WHEN buyer
  switches pending order to bank transfer → unpaid díjbekérő with option's
  `fizmod`, 8-day deadline.
- **Scenario: The fresh Átutalás placement issues the díjbekérő** — WHEN buyer
  picks Átutalás at checkout and submits → saved choice fires same unpaid
  díjbekérő — order lines on full-prepay variant, deposit line on deferred.
- **Scenario: A repeated event never issues twice** — WHEN same document event
  fires twice for one order → one IssuedDocument row; Agent received one request.
- **Scenario: A Számlázz refusal is not a loop** — WHEN Agent answers request with
  error → failure logged with order code + error code; job settles; no further
  attempt; owner gets private order note + alert email with Agent reason.
- **Scenario: Számlázz.hu asks to retry later** — WHEN Agent answers error 1 or
  167 → job retries minutes apart within 5-attempt budget; owner told only if
  last attempt also refused.
- **Scenario: A pickup order's invoice** — WHEN pickup order (no delivery
  address) paid → számla made out to billing address.
- **Scenario: The document follows the order's language** — WHEN document issued
  for English/Slovak checkout order → request carries
  `<szamlaNyelve>en</szamlaNyelve>` / `<szamlaNyelve>sk</szamlaNyelve>` — Hungarian
  order carries `hu`.
- **Scenario: The document's lines follow the order's language** — WHEN document
  issued for Slovak order whose product has Slovak name → product line carries
  Slovak name; shipping line "Doprava"; quantity unit "ks".
- **Scenario: Production without a key stays silent** — WHEN invoicing config off
  in production → plugin boots; no event enqueues job.
- **Scenario: A deficit's delta díjbekérő** — WHEN buyer chooses bank transfer for
  `ArrangingAdditionalPayment` deficit on HU order → unpaid delta díjbekérő for
  deficit issued; Számlázz.hu delivers email.
- **Scenario: The paid increase corrects the invoice** — WHEN buyer pays invoiced
  order's deficit and payment settles → original settlement document not
  re-issued; one positive helyesbítő számla referencing it issued.
- **Scenario: The increase's settlement event repeats** — WHEN same settled
  increase fires correction twice → one IssuedDocument row; Agent received one
  request.

## Barion reconciliation sweep

Callback is fast path, never sole source of truth: lost callback must not strand
payment. Worker's scheduled `barion-reconcile` task (every 5 min,
[ADR 0021](../adr/0021-barion-payment-integration.md) §5) walks `BarionPayment`
rows stuck in `Processing` older than 10 min (intent `createdAt`) + `Switched`
rows of last 2 h (30-min gateway window + margin: abandoned payment can still be
paid); re-queries each payment's authoritative PaymentState v4 by paymentId;
converges DB row, recorded Payment, order state through same function as callback
job (`reconcilePayment`).

- **Pacing:** ≤20 payments/run; one gateway re-query per payment per run; ~2 s
  between re-queries; strictly serialized. Barion's 429 rule (one PaymentState
  query per paymentId per 5 s) held by API client for server-side callers
  (callback, refund, gateway-status polling): pacing queue serializes payment's
  state queries, waits 5 s out. Sweep worker-only and drops rate-limited/failed
  re-query instead of waiting (next run re-queries) — cross-process 429 against
  server queries possible and non-fatal.
- **Worker-only:** registered on scheduler like GLS poll
  (DefaultSchedulerStrategy), so exactly one process runs it even while server +
  worker both alive.
- **Idempotency:** only row awaiting verdict (`Processing`, or `Switched` for
  Succeeded payment) converges (fresh re-read guards callback race). Payment
  already on order (Barion id = Payment's `transactionId`) is repeated callback:
  only row verdict changes. Re-queried state with no verdict yet (`Pending`)
  changes nothing; row left for next run.
- **Money order does not take — owner told:** Succeeded payment order cannot take
  (already covered/deposit recorded — buyer paid twice — or order left payable
  states, e.g. cancelled) records nothing; row rests as `Succeeded` (never
  re-queried); owner gets private order note + one email (`barion-alert`) with
  amount + Barion payment id, to refund in Barion. Card payment on `Switched` row
  (buyer switched to transfer then paid abandoned gateway tab) recorded like any
  payment — order settles; díjbekérő deleted (see withdrawal); owner told in case
  transfer arrives too.

- **Scenario: A lost callback is caught by the sweep** — WHEN `Processing` Barion
  payment older than 10 min and gateway answers Succeeded → order settles exactly
  as callback would (Payment recorded; row `Succeeded`).
- **Scenario: The sweep never records twice** — WHEN sweep (or sweep racing
  callback) runs over already converged payment → no second Payment; only row
  verdict changes.
- **Scenario: The buyer paid twice** — WHEN second gateway attempt succeeds after
  order settled → nothing more recorded; row rests `Succeeded`; owner gets note +
  email to refund in Barion.
- **Scenario: Paid after the switch to transfer** — WHEN buyer pays abandoned
  gateway tab after switching to bank transfer → card payment recorded, settles
  order; owner told díjbekérő deleted.
- **Scenario: The gateway-cancelled payment is marked, not recorded** — WHEN
  sweep re-queries stranded payment and Barion answers Canceled/Failed or Expired
  → row carries verdict; no Payment recorded; order stays `ArrangingPayment`.
- **Scenario: A failed re-query is not a loop** — WHEN sweep re-query rate-limited
  (429) or fails → run logs it and moves on; next scheduled run re-queries row.

## The GLS label's deposit guard

`gls` fulfillment handler refuses label for deposit-bearing afterpay order whose
deposit not yet recorded (still `ArrangingPayment`): otherwise courier would
collect deposit too, breaking deposit-now, rest-at-handover. After deposit,
label's COD amount = outstanding total (remainder, subtracting settled payments
net of settled refunds). Raised `DepositPaid` order's increase rides in that
remainder — no online payment; courier collects updated amount
([customer-order-page spec](customer-order-page.md)).

- **Scenario: Label before the deposit** — WHEN owner fulfills `gls-utanvet` order
  still in `ArrangingPayment` → refused naming deposit; nothing at GLS.
- **Scenario: Label after the deposit** — WHEN deposit recorded and owner
  fulfills → label collects remainder (total − deposit).

## Refunds and cancellations

- Refunds **always owner-authorized on dashboard** — nothing auto-refunds on
  cancellation (customer-initiated cancellation goes through owner, who
  authorizes full/partial refunds).
- Prepaid and COD orders (incl. COD deposits) refundable at owner discretion via
  Vendure standard refund flow; order page's read-only "Visszatérítés" block
  (below Payments card) shows refundable balance, pending refunds, settlement
  reminders (nothing auto-refunds/auto-issues from it).
- Cancelling and refunding separate owner acts. Order page ⋯ menu carries
  **"Rendelés törlése"** (offered while `Cancelled` is next state): after
  confirmation cancels every line + shipping (Vendure `cancelOrder`; tracked stock
  released), moves no money — owner refunds afterwards in Vendure's
  "Visszatérítés és törlés" dialog (no line selected, amount set with "Override").
  Refund alone never changes state.
- Refunding **part of a set** goes through order modification, not refund dialog:
  dialog's line cancellation keeps promotion adjustments (set discount stays on
  remaining lines); modification re-prices order (broken set loses discount) and
  asks exactly the difference as refund.
- **Down-modification** owes back only what was paid beyond new total (never
  below zero): fully paid order refunds whole decrease as before; `DepositPaid`
  order whose new total still covers deposit needs no refund — decrease comes off
  unpaid remainder courier collects.
- When down-modification on `DepositPaid` order leaves
  `totalCoveredByPayments(order) >= order.totalWithTax` (no COD remainder to
  collect), exiting `Modifying → DepositPaid` immediately transitions
  `DepositPaid → PaymentSettled` and fires végszámla.
- When `paid < order.totalWithTax`, exiting `Modifying` into
  `ArrangingAdditionalPayment` remains allowed even after prior modifications so
  GLS delivery settlement (`Shipped → Modifying → ArrangingAdditionalPayment`)
  completes normally.
- Vendure requires refund for every decrease, so `@vendure/core` (OrderModifier +
  manual payment recording same way) and `@vendure/dashboard` (modification
  preview's required refund) carry pnpm patches; Vendure's
  `checkModificationPayments` switched off in favour of same deposit-aware rule
  in lifecycle order process.
- Modification on order with **live GLS label** (`gls` fulfillment neither
  `Cancelled` nor `Delivered`) refused at preview and save until owner cancels
  GLS fulfillment first, so parcel's frozen COD amount cannot diverge from
  Vendure order total.

- **Scenario: A deposit order's decrease within the remainder** — WHEN owner
  removes items from `DepositPaid` order and new total still covers paid deposit
  → preview requires no refund; modification saves without one; order returns to
  `DepositPaid`.
- **Scenario: A decrease below the paid money** — WHEN new total falls below what
  was paid → difference must be refunded, as any fully paid order.

- **Up-modification** allowed: increase becomes deficit buyer settles on order
  page ([customer-order-page spec](customer-order-page.md)). Exit decides
  collection — paid/invoiced order leaves `Modifying` into
  `ArrangingAdditionalPayment` (Barion, or delta díjbekérő on HU bank transfer;
  EUR orders Barion only), while `DepositPaid` COD order returns to `DepositPaid`
  without new payment, increase joining remainder GLS courier collects. Increase
  settles only when it carries a payment; delivery-collected COD remainder is one
  exception, mirroring decrease rule. Entering `ArrangingAdditionalPayment`
  allowed only while `paid < order.totalWithTax`; when increase's payment settles
  against existing settlement document, positive helyesbítő számla references it
  (document firing section). Live-label refusal unchanged — raise after label
  exists waits for fulfillment cancellation first. New total comes from Vendure's
  own dry run in transaction always rolled back.

- **Scenario: A raise on an invoiced order** — WHEN owner previews/saves
  modification whose new total exceeds current total on `PaymentSettled` order →
  preview + save accept raise; leaving `Modifying` into
  `ArrangingAdditionalPayment` allowed with deficit named.
- **Scenario: A raise on a COD order** — WHEN owner raises `DepositPaid` order's
  total → order returns to `DepositPaid` with no payment recorded; GLS label
  collects increased remainder.

- **Silent shipping-method replace/drop** (Vendure shipping recalculation found
  current method ineligible — e.g. COD order subtotal dropped below
  `orderMinimum` — and fell back to cheapest eligible method) refused at preview
  and save alike; owner must choose new method explicitly or turn off shipping
  recalculation.

- **Scenario: A silent shipping-method swap is refused** — WHEN owner
  previews/saves modification without explicitly choosing shipping method and
  recalculation would change/remove order's method → refused before anything
  saved; order keeps original method.

- Modification/draft-order edit prices with dashboard active channel → allowed
  only in order's own storefront channel (ADR 0022 decision 14). Every order also
  visible from default channel, admin superset (ADR 0025); HU order modified only
  with `hu` active; EUR order only with `eur`.

- **Scenario: An order is modified only in its own channel** — WHEN owner
  previews/saves modification or edits draft order while active channel ≠ order's
  storefront channel → refused naming channel to switch to; order unchanged.

- **Settled payment never cancelled:** payment process
  (`backend/src/payment-state-process.ts`) closes Vendure `Settled → Cancelled`,
  so dashboard offers no "Cancel payment" and `cancelPayment` refused. No handler
  of ours cancels at gateway — would move no money yet leave order unpaid
  (`Modifying` order could not return to `PaymentSettled`) and money unrefundable.
  Settled money returns only through refund. Unsettled payments stay cancellable.

- **Scenario: A settled payment stays settled** — WHEN owner tries to cancel
  settled payment → no cancellation offered; `cancelPayment` refused; payment +
  order state unchanged.
- **Scenario: Cancel first, refund after** — WHEN owner cancels paid order from ⋯
  menu → order `Cancelled`; payments untouched; refund dialog stays available.
- **Scenario: Deposit refund rides the normal flow** — WHEN owner refunds COD
  deposit payment → Refund created (Pending for bank-transfer refund until owner
  settles; Settled immediately for Barion refund).

### The settled refund's document follow-up

- Money first, document second: document job enqueued **only from refund's
  settle** (`RefundStateTransitionEvent` → `Settled`; both Barion synchronous
  settle inside `refundOrder` and owner `settleRefund` on bank-transfer refund),
  never from refund creation.
- `refund-document` job re-reads refund, finds settlement document refunded money
  rode in on (issued végszámla once one exists, even for `role: "deposit"` payment
  — Számlázz.hu forbids stornóing paired előlegszámla; otherwise
  `role: "deposit"` payment → issued előlegszámla, or számla/végszámla) and
  issues:

| Refund vs. the document it corrects | Document                                                                                                                                                                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| refund covers the document          | **stornó** (`xmlszamlast`, `<tipus>SS</tipus>`, `<szamlaszam>` = voided document number), recorded as kind `storno` with voided document's amount negated                                                                                                                         |
| partial                             | **helyesbítő számla** (`helyesbitoszamla` + `helyesbitettSzamlaszam` = issued document number) with itemized negative product/shipping lines, a generic negative remainder line on a shortfall, or one generic negative line when it can't itemize; recorded as kind `helyesbito` |

- **Itemized helyesbítő:** positive `RefundLine` → negative product line (localized
  variant name, refunded quantity, negated `proratedUnitPriceWithTax × quantity`
  gross, order line VAT rate/fallback; zero-gross skipped); a linked
  `OrderModification` supplies negative quantity deltas when there are no positive
  `RefundLine`s. `refund.shipping > 0` → one negative shipping line at the shipping
  line's VAT rate (even if current shipping is zero). Reconcile to `refund.total`:
  exact → itemized; shortfall → itemized + generic remainder line; overshoot →
  generic line (except a whole single-payment reductions-only modification refund
  with one product line, rescaled to the refunded item amount). Amount-only/override
  refunds, mixed/split modification refunds and előlegszámla corrections → one
  generic negative line under order VAT mode; same per-line arithmetic holds for
  negated amounts.

- COD deposit's kept money never fires document: gate blocked refund; előlegszámla
  stays valid. Refund settling against deposit payment (fulfillment not started —
  allowed): előlegszámla follows same stornó/helyesbítő rule as any settlement
  document.
- Refunding `cod-remainder` payment after delivery = **accepted gap**:
  made-to-order products carry no standard post-delivery refund criteria, so
  `"cod-remainder"` stays intentionally unmapped in `fizmodForMethod`; if refund
  settles against it, invoicing flags order (private note +
  `SzamlazzFlagEvent` alert email) for manual handling in Számlázz.hu.
- Issuance idempotent per refund: IssuedDocument row carries refund id
  (`refundId`); repeated settle event/re-enqueued job issues nothing. Settlement
  document not yet appeared gives back and retries within attempt budget (same
  rule as paired végszámla); Számlázz refusal logged, not retried.
- **Barion refunds:** handler's `createRefund` against `POST /v2/Payment/Refund`
  (`POSKey`, `PaymentId`, per-transaction `TransactionsToRefund` — full/partial on
  `Succeeded` payments; wallet must hold balance; card refunds can take up to 30
  days to reach buyer). Refund verification counts `Refund`, `RefundToBankCard`,
  `RefundToBankAccount` transactions and subtracts `StornoUnSuccessful…`
  reversals. Gateway I/O runs outside `pessimistic_write` DB transaction; if
  post-refund state query can't confirm refund, service records what Barion
  reports + flags order (private note + `BarionAlertEvent` email) instead of
  throwing/rolling back.
- **Bank-transfer refunds:** owner's own outgoing transfer; Refund row stays
  Pending until her `settleRefund` records money — document follow-up applies
  identically.

- **Scenario: The full refund storno's the document** — WHEN settled refund covers
  settlement document it corrects → stornó issued carrying voided document number;
  one `storno` IssuedDocument row stamped with refund id exists.
- **Scenario: The partial refund issues the helyesbítő** — WHEN settled refund
  does not cover document it corrects → helyesbítő számla issued paired to
  document number with negative lines for refunded product lines and shipping,
  plus a generic negative remainder line when those total less than the refund —
  or one generic negative line for an amount-only/override refund, előlegszámla
  correction or unreconciled itemization.
- **Scenario: One document per refund** — WHEN same settled refund fires follow-up
  twice → Agent received one request; one IssuedDocument row exists.
- **Scenario: The kept deposit issues nothing** — WHEN started order's deposit
  refund refused by gate → no document job enqueued; előlegszámla stays valid.
- **Scenario: The bank-transfer refund settles into the same flow** — WHEN owner
  settles Pending refund after sending money back → document follow-up runs
  exactly as Barion refund.

## Returned

- GLS status poll moves order to `Returned` when parcel **actually returned to
  sender** (GLS problem codes 23/40) — state entry is the flag; automatic act
  stops there, no auto-cancel.
- Other problem statuses (16 no cash, 17 refused, 20 address) never leave delivery
  path; stay owner-flagged as before.
- Owner exits from `Returned`: `Cancelled` (deposit kept per refund policy) or
  back into fulfillment path (`Shipped` after re-fulfillment).

- **Scenario: Parcel returned to sender** — WHEN GLS reports 23 or 40 for
  handed-over parcel of `Shipped` order → order in `Returned`; owner emailed;
  order carries private note as before.
- **Scenario: Re-fulfillment after a return** — WHEN owner cancels returned
  fulfillment and hands over new parcel → order moves `Returned → Shipped` with
  new parcel.

## The Számlázz.hu IPN and the reconciliation sweep

HUF bank-side money (prepaid transfers, deficit transfers, COD deposits via
transfer) reaches backend through Számlázz.hu IPN — COD remainder does not: GLS
delivery records it (settle-on-delivery leg above)
([ADR 0021](../adr/0021-barion-payment-integration.md) §5,
docs/szamlazz-api.md §6.1). Receiver is fast path; sweep is correctness mechanism
— both act only on **re-queried** document state (`action-szamla_agent_xml`,
never pushed amounts) and converge through one `applyDocumentState` function.

- IPN payload has no currency field; amount fields accepted only as whole HUF
  units. Malformed/fractional amount refused.
- IPN resolving to non-HUF order never reconciled: when payments cover total
  discarded silently (Barion-paid order's issued-paid számla fires one for
  nothing — callback already recorded payment); otherwise leaves private
  ORDER_NOTE to check order by hand — no email, no document query, no payment
  recorded. Bank transfer settles HUF orders only, so bank-side money reaches
  non-HUF order only through owner's manual documents.

### The receiver

- `POST /payments/szamlazz/ipn/<token>` (token `SZAMLAZZ_IPN_TOKEN` production,
  `TEST_SZAMLAZZ_IPN_TOKEN` outside).
- Trust: URL token; Számlázz.hu sender-IP allowlist (`SZAMLAZZ_IPN_IP_HEADER`
  names forwarded-IP header behind proxy, else socket IP; `SZAMLAZZ_IPN_IPS`
  overrides documented IP list); re-query.
- Receiver **always answers 200 on processing failures** — any non-200 drops IPN
  permanently; only connection failures retried by Számlázz.hu.
- Wrong/unset token → 404 (unset secret leaves receiver inactive, accepting
  nothing); non-allowlisted sender → 403.
- Correlation: document number (`szlahu_szamlaszam`) or parent díjbekérő of
  auto-issued invoice (`szlahu_dijbekero_szama`) against IssuedDocument rows,
  else order code (`szlahu_rendelesszam`).

### What a document state means (the routing)

| Fresh document (`<tipus>`)                              | Order state, coverage                                                                                 | Action                                                                                                                                                                                            |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| végszámla (`VS`, issued paid at GLS delivery)           | any                                                                                                   | nothing — remainder recorded at delivery; document carries no news; never Payment, never flag                                                                                                     |
| any, cumulative ≤ 0, deadline passed                    | `ArrangingPayment` or `ArrangingAdditionalPayment`                                                    | flag (unpaid deadline)                                                                                                                                                                            |
| díjbekérő / számla / előlegszámla, deposit arrangement  | `ArrangingPayment`, cumulative ≥ deposit                                                              | record via `recordDepositPayment` (shared payment-method-agnostic deposit recording) → `DepositPaid`; if cumulative > deposit, record private order note + fire `SzamlazzFlagEvent` naming excess |
| díjbekérő / számla, deposit arrangement                 | `ArrangingPayment`, 0 < cumulative < deposit                                                          | flag (partial transfer; deposit branch cannot express partial deposit)                                                                                                                            |
| díjbekérő / számla (deficit's delta díjbekérő included) | `ArrangingPayment` or `ArrangingAdditionalPayment`, cumulative > covered                              | record delta as settled `bank-transfer` payment (clamped to deficit; excess logged) — partial arrival holds order; next IPN/sweep adds rest                                                       |
| any                                                     | covered ≥ cumulative, or order left payable states (`ArrangingPayment`, `ArrangingAdditionalPayment`) | nothing (idempotency guard: cumulative amounts overwrite, never add — duplicates collapse)                                                                                                        |
| a document we didn't issue (no IssuedDocument row)      | order is known                                                                                        | private ORDER_NOTE, no state change; order we cannot name at all logged only                                                                                                                      |

- Recorded full-prepay payment settles order through normal state process
  (Vendure payment process), also fires számla hook; recorded deposit moves order
  to `DepositPaid`, fires előlegszámla hook.
- Recorded deficit payment in `ArrangingAdditionalPayment` settles order same
  way — számla hook fires nothing new for already invoiced order (idempotency
  holds); paid increase correction is positive helyesbítő (document firing).
- Deposit-arrangement recording stays `ArrangingPayment`-only.

### The sweep

- Worker runs sweep on startup (documents whose paid state may have changed while
  down) and low-frequency schedule (`szamlazz-reconciliation-sweep`, every 6 h,
  DefaultSchedulerStrategy like GLS poll).
- Walks payment-relevant orders only — our DB is index, Számlázz.hu has no list
  endpoint — placed orders with IssuedDocument rows still in `ArrangingPayment`
  or `ArrangingAdditionalPayment`; re-queries each order's newest document by
  order number; reconciles via `applyDocumentState`.
- Pacing: ≤10 orders/run; one query/order; ~2 s between queries; no in-run
  retries (next run covers failure — Számlázz.hu guidance bans loops).

- **Scenario: A lost IPN is caught by the sweep** — WHEN díjbekérő transfer paired
  while backend down → sweep re-query records payment (settles order) exactly as
  IPN would.
- **Scenario: A deadline-passed unpaid díjbekérő is flagged, not recorded** — WHEN
  sweep re-queries document whose deadline passed with no payments → owner noted +
  emailed once per document.
- **Scenario: A duplicate IPN converges** — WHEN same IPN (or re-query) processes
  twice → covered total collapses it: no second Payment, no second document.
- **Scenario: The receiver never answers non-200 on failure** — WHEN re-query or
  recording throws → route answers 200; failure logged loudly; sweep reconciles
  missed state.
- **Scenario: The receiver is inactive without a token** — WHEN no IPN token
  configured → route answers 404; no body processed however crafted.
