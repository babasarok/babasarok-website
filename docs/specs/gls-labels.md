# GLS labels

Lets owner create a GLS parcel label for a placed order from dashboard through
Vendure native fulfillment ("Fulfill order") with `gls` fulfillment handler
against MyGLS ([ADR 0020](../adr/0020-gls-labels-via-mygls-api.md)). Tracking
afterwards (shipped/delivered, pickup arrival, problem statuses, buyer's
"shipped" and "ready for pickup" emails) belongs to polling worker (ADR 0020
S3).

## Requirements

### Label creation

- GLS methods (`gls-elore-utalas`, `gls-utanvet`, EUR channel's prepaid-only
  Slovak home `gls-sk-home`, [ADR 0022](../adr/0022-channel-per-market-rollout.md)
  M8) SHALL use `gls` handler; dashboard preselects it for such orders.
- All methods label under one Hungarian GLS account — shop ships from Hungary,
  Slovak destinations included ([ADR 0020](../adr/0020-gls-labels-via-mygls-api.md)
  single-account amendment).
- Fulfilling creates one GLS parcel for whole order: parcel number → fulfillment
  tracking code; method `GLS`; order code = parcel client reference and printed
  label content.
- Delivery address = order's shipping address — house number rides
  `streetLine2`, split into GLS numeric house number + rest ("12/A" → 12 + "/A");
  recipient phone (address's, else customer's) + email = delivery contact.
- Sender = global settings' **GLS feladó** — one pickup address every channel.
- Handler SHALL refuse (Hungarian reason as fulfillment error; nothing created at
  GLS) when:
  - delivery method not a GLS one;
  - order already has non-cancelled GLS fulfillment (GLS would create second
    parcel);
  - order is deposit-bearing utánvét with deposit not recorded (still
    `ArrangingPayment`) — courier would collect deposit too, breaking
    deposit-now, rest-at-handover ([order-lifecycle spec](order-lifecycle.md));
  - fulfillment doesn't cover every line in full;
  - shipping address lacks name, street, city, postal code or country (reason
    names missing parts);
  - global GLS sender incomplete (reason names missing parts + where to fill).
- Label creation SHALL never retry automatically. When GLS doesn't answer, reason
  warns parcel may still exist; check MyGLS (by order code) before retry.

- **Scenario: Prepaid order** — WHEN owner records bank transfer on
  `gls-elore-utalas` order and fulfills → fulfillment carries parcel number as
  tracking code; label collects no cash.
- **Scenario: Utánvét order** — WHEN `gls-utanvet` order fulfilled after deposit
  recorded → label collects outstanding total (remainder after deposit) in
  order's currency, order code as COD reference; fully paid order collects
  nothing.
- **Scenario: Utánvét order before its deposit** — WHEN deposit-bearing
  `gls-utanvet` still in `ArrangingPayment` fulfilled → refused naming deposit;
  nothing created at GLS.
- **Scenario: Partial fulfillment** — WHEN owner fulfills only some items with
  `gls` handler → refused; no parcel created.
- **Scenario: Slovak order** — WHEN `gls-sk-home` order with Slovak address
  fulfilled → parcel created under Hungarian account with Slovak address,
  collects no cash; fulfillment carries parcel number as tracking code.

### Parcel shop delivery

- `gls-csomagpont` SHALL label to buyer's chosen pickup point (order's recorded
  `pickupPoint` snapshot) via GLS PSD (Parcel Shop Delivery): point's GLS
  identifier as drop-off id; delivery address = point's own address (name,
  street, house number, city, postal code, country from snapshot).
- Buyer is only parcel contact — name (shipping address recipient, else
  customer's own, surname first), phone (address's, else customer's), email.
  Point orders carry no shipping address, so checkout contact details reach GLS
  from customer.
- PSD makes contact name + phone mandatory: missing → handler refuses. Buyer's
  empty shipping address never enters point parcel; `FinalDeliveryAddress`
  backup not used.
- Point orders prepaid only: label never collects cash regardless of payments.
  Refusal rules, one-parcel-per-order, never-retried rules carry over from home
  delivery. Additionally refuses (Hungarian reason; nothing at GLS) when:
  - no recorded pickup point;
  - recorded point incomplete — GLS identifier, name, street, city, postal code
    or country missing (reason names parts);
  - buyer's contact lacks GLS-required name or phone in both shipping address
    and customer (reason names parts).

- **Scenario: Prepaid point order** — WHEN owner records payment on
  `gls-csomagpont` order and fulfills → parcel created for point's GLS identifier
  with point's address as delivery address and buyer as contact; collects no
  cash.
- **Scenario: Point order without a chosen point** — WHEN order without recorded
  pickup point fulfilled → refused naming missing csomagpont; nothing at GLS.
- **Scenario: Incomplete point snapshot** — WHEN recorded point lacks a required
  part → refused naming missing parts; nothing created.
- **Scenario: Home orders unaffected** — WHEN home-delivery GLS order fulfilled →
  labels to shipping address as before, even when pickup point recorded.

### Label file

- Label PDF stored privately at creation (GLS hands it out once); served only via
  admin API `glsLabel(fulfillmentId)` to admins with order-read permission.
- Dropped when fulfillment cancelled or parcel delivered; afterwards `glsLabel`
  returns nothing; reprints go through MyGLS.

### Cancellation

- Cancelling GLS fulfillment SHALL delete parcel at GLS first. GLS refusal (e.g.
  already handed over) blocks cancellation with GLS's reason.
- Parcel already gone at GLS (deleted in MyGLS) doesn't block.
- Parcel created in another GLS environment (e.g. live parcel in preview's copy
  of production) SHALL NOT be deleted from this one; cancellation blocked with
  that reason.
- After cancellation, order can be fulfilled with a new label.

- **Scenario: Relabel** — WHEN owner cancels GLS fulfillment and fulfills again →
  first parcel deleted at GLS; PDF gone; new fulfillment has new parcel number.

### Status polling

Every 10 min, worker SHALL poll open parcels of this GLS mode (`gls_parcel` rows
not deleted at GLS; fulfillment not `Delivered`/`Cancelled`) via
`GetParcelListStatuses` (≤100 parcel numbers/call, `LanguageIsoCode: HU`;
not-yet-handed-over parcel answers error 26, skipped quietly). Poll moves only
fulfillment — Vendure moves order — from parcel's full status history:

- **Handed over (status 1):** mark fulfillment `Shipped`; email buyer in order's
  own language (checkout language recorded at placement; Hungarian for earlier
  orders) with parcel number and tracking link
  `https://gls-group.eu/HU/en/parcel-tracking?match=<csomagszám>`; with recorded
  pickup point, shipped email also names it (name, street with house number,
  city). Also happens for problem/arrival parcel already handed over; never for
  parcel history marks delivered.
- **Pickup-point arrival (55 delivered at ParcelShop, 56 stored in ParcelShop, 97
  placed in parcellocker):** email buyer once per parcel in order's own language
  — naming pickup point from order's snapshot (name, street with house number,
  city; 0–24 hint for locker), asking to bring pickup code + ID, GLS's own
  notification naming code details — and record private order note. Moves
  nothing: parcel already `Shipped` (or pre-handover transition above marks it).
  Later arrival status never repeats email.
- **Delivered (5/54/58/92; 59 parcelshop pickup, point parcel's delivery):** mark
  fulfillment `Delivered` — Vendure closes order — and drop stored label PDF,
  once authorized + settled payments cover total. GLS delivers utánvét only
  against courier collection, so for deposit-bearing utánvét delivery is
  remainder's payment: poll first records it — settled `cod-remainder` payment of
  outstanding total (amount label collected), parcel number as transaction id,
  `role: "remainder"` — via settle-on-delivery leg into `PaymentSettled`
  (végszámla fires), then closes order ([order-lifecycle spec](order-lifecycle.md)).
  Any other order whose payments don't cover holds in `Shipped`, logged.
- **Problem status (16 no cash, 17 refused, 20 address problem, 23/40 returned,
  57 pickup point max storage exceeded, 401/402/404 parcellocker capacity,
  oversize + technical problems):** email owner (channel's notification address)
  once per distinct problem code — new code notifies again, same code never
  repeats — and record private order note. Refused/unpaid COD parcel never
  reaches "delivered": these statuses report refusal. Parcel returned to sender
  (23/40) additionally moves `Shipped` order to custom `Returned` — automatic act
  stops at flag; owner exits (cancel, or re-fulfill back to `Shipped`) manual
  ([order-lifecycle spec](order-lifecycle.md)).
- **Transit noise:** statuses after latest delivery/problem SHALL NOT change
  verdict; delivery anywhere in history wins over earlier problem (re-attempt
  succeeded), as does arrival after earlier problem (locker full, then took
  parcel); arrival after delivery changes nothing; problem after delivery/arrival
  is reported (parcel no longer waits at point).

Verdict SHALL be pure decision over date-ordered history (integer status codes
matched numerically so zero-padded wire strings like `"01"`/`"05"` match
`"1"`/`"5"`). Poll SHALL NOT retry failed call beyond next scheduled run; SHALL
alert owner — CCing global settings maintainer email (`maintainerEmail`, fallback
`MAINTAINER_EMAIL`) when configured — with private order note when tied to parcel:

- after 3 consecutive failed `GetParcelListStatuses` polls (e.g. expired
  credentials, sustained outage, schema drift), once until a poll succeeds;
- on per-parcel GLS errors other than 26, once per distinct error code;
- on fulfillment transition failures, once per target state;
- when parcel has statuses outside known pre-handover codes (`51`, `86`) that
  still produce no status decision, once per set of unexpected codes.

- **Scenario: Utánvét delivered** — WHEN GLS reports utánvét parcel delivered
  while payments cover only deposit → poll records remainder as `cod-remainder`
  payment with parcel number; order settles (végszámla); fulfillment + order
  `Delivered`; PDF dropped — whether already `Shipped` or first seen on delivery.
- **Scenario: The English order's shipped email** — WHEN GLS hands over parcel of
  English-checkout order → shipped email is English variant (subject + body),
  same parcel number + tracking link.
- **Scenario: Refused parcel** — WHEN GLS reports 17 after hand-over → buyer got
  shipped email (parcel did travel); owner gets one problem email for 17 with
  GLS description; order carries private note; later 23 emails again.
- **Scenario: Ready for pickup, once** — WHEN point parcel's history reaches
  pickup point (1 then 55, later 56) → buyer got exactly one ready-for-pickup
  email in order's language naming recorded point; private note; fulfillment
  stays Shipped.
- **Scenario: Point parcel picked up** — WHEN GLS reports 59 after arrival →
  fulfillment + order Delivered; PDF dropped — point orders prepaid, no remainder
  recorded.
- **Scenario: Storage time exceeded** — WHEN GLS reports 57 after arrival →
  owner gets one problem email for 57 (later 23 emails again); return moves
  Shipped order to Returned.
- **Scenario: Home parcels unaffected** — WHEN home-delivery parcel reports only
  home-delivery/transit codes → verdicts unchanged; point statuses never
  override delivery or reported problem.
