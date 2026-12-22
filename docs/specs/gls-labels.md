# GLS labels

Lets the owner create a GLS parcel label for a placed order from the dashboard
through Vendure's native fulfillment ("Fulfill order") with the `gls`
fulfillment handler against MyGLS ([ADR 0020](../adr/0020-gls-labels-via-mygls-api.md)).
Tracking afterwards (shipped/delivered, pickup arrival, problem statuses,
buyer's "shipped" and "ready for pickup" emails) belongs to the polling worker
(ADR 0020's S3).

## Requirements

### Label creation

The GLS delivery methods (`gls-elore-utalas`, `gls-utanvet`, and the EUR
channel's prepaid-only Slovak home delivery `gls-sk-home`,
[ADR 0022](../adr/0022-channel-per-market-rollout.md) M8) SHALL use the `gls`
fulfillment handler, preselected by the dashboard for such orders. Every method
labels under the one Hungarian GLS account — the shop ships from Hungary,
Slovak destinations included ([ADR 0020](../adr/0020-gls-labels-via-mygls-api.md)'s
single-account amendment). Fulfilling SHALL create one GLS parcel for the whole
order: the parcel number becomes the fulfillment's tracking code, its method is
`GLS`, and the order code is the parcel's client reference and printed label
content. Delivery address is the order's shipping address — house number rides
`streetLine2` and splits into GLS numeric house number and rest ("12/A" → 12 +
"/A") — with recipient phone (address's, else customer's) and email as delivery
contact. Sender is the global settings' **GLS feladó** setting — one pickup
address for every channel.

The handler SHALL refuse, with a Hungarian reason as the fulfillment error and
nothing created at GLS, when:

- the delivery method is not a GLS one;
- the order already has a non-cancelled GLS fulfillment (GLS would create a
  second parcel);
- the order is a deposit-bearing utánvét order whose deposit is not yet recorded
  (still in `ArrangingPayment`) — otherwise the courier would collect the
  deposit too, breaking deposit-now, rest-at-handover
  ([order-lifecycle spec](order-lifecycle.md));
- the fulfillment does not cover every line in full;
- the shipping address lacks name, street, city, postal code or country (the
  reason names missing parts);
- the global GLS sender is incomplete (the reason names missing parts and where
  to fill them).

Label creation SHALL never be retried automatically. When GLS does not answer,
the reason warns that the parcel may still exist and to check MyGLS (by order
code) before retrying.

- **Scenario: Prepaid order**
  - WHEN the owner records bank transfer on a `gls-elore-utalas` order and
    fulfills it
  - THEN the fulfillment carries the parcel number as tracking code and the
    label collects no cash
- **Scenario: Utánvét order**
  - WHEN a `gls-utanvet` order is fulfilled after its deposit is recorded
  - THEN the label collects the outstanding total (remainder after deposit) in
    the order's currency with the order code as COD reference; a fully paid
    order collects nothing
- **Scenario: Utánvét order before its deposit**
  - WHEN a deposit-bearing `gls-utanvet` order still in `ArrangingPayment` is
    fulfilled
  - THEN the fulfillment is refused naming the deposit, nothing created at GLS
- **Scenario: Partial fulfillment**
  - WHEN the owner fulfills only some items with the `gls` handler
  - THEN the fulfillment is refused and no parcel is created
- **Scenario: Slovak order**
  - WHEN a `gls-sk-home` order with a Slovak delivery address is fulfilled
  - THEN the parcel is created under the Hungarian account with the Slovak
    address, collects no cash, and the fulfillment carries the parcel number as
    tracking code

### Parcel shop delivery

`gls-csomagpont` SHALL label to the buyer's chosen pickup point (the order's
recorded `pickupPoint` snapshot) through GLS's PSD (Parcel Shop Delivery)
service: the point's GLS identifier as drop-off id, and the point's own address
(name, street, house number, city, postal code, country from the snapshot) as
delivery address. The buyer is only the parcel's contact — name (shipping
address recipient, else customer's own, surname first), phone (address's, else
customer's) and email. Point orders carry no shipping address, so checkout
contact details reach GLS from the customer. PSD makes contact name and phone
mandatory: when missing, the handler refuses. The buyer's empty shipping
address never enters a point parcel, and the `FinalDeliveryAddress` backup is
not used.

Point orders are prepaid only: the label never collects cash, regardless of
payments. The refusal rules, one-parcel-per-order and never-retried rules carry
over from home delivery. Additionally the handler SHALL refuse, with a
Hungarian reason and nothing created at GLS, when:

- the order has no recorded pickup point;
- the recorded point is incomplete — GLS identifier, name, street, city, postal
  code or country missing (the reason names missing parts);
- the buyer's contact lacks the GLS-required name or phone in both shipping
  address and customer (the reason names missing parts).

- **Scenario: Prepaid point order**
  - WHEN the owner records payment on a `gls-csomagpont` order and fulfills it
  - THEN the parcel is created for the point's GLS identifier with the point's
    address as delivery address and buyer as contact, collecting no cash
- **Scenario: Point order without a chosen point**
  - WHEN a `gls-csomagpont` order without a recorded pickup point is fulfilled
  - THEN the fulfillment is refused naming the missing csomagpont, nothing
    created at GLS
- **Scenario: Incomplete point snapshot**
  - WHEN the recorded pickup point lacks a required part
  - THEN the fulfillment is refused naming the missing parts, nothing created
- **Scenario: Home orders unaffected**
  - WHEN a home-delivery GLS order is fulfilled
  - THEN the parcel labels to the shipping address as before, even when a
    pickup point is recorded on the order

### Label file

The label PDF SHALL be stored privately at creation (GLS hands it out once) and
served only through the admin API's `glsLabel(fulfillmentId)` to admins with
order-read permission. It SHALL be dropped when the fulfillment is cancelled or
the parcel delivered; afterwards `glsLabel` returns nothing and reprints go
through MyGLS.

### Cancellation

Cancelling a GLS fulfillment SHALL delete the parcel at GLS first. When GLS
refuses (e.g. already handed over), cancellation SHALL be blocked with GLS's
reason. A parcel already gone at GLS (deleted in MyGLS) does not block it. A
parcel created in another GLS environment (e.g. a live parcel in a preview's
copy of production) SHALL NOT be deleted from this one; cancellation is blocked
with that reason. After cancellation the order can be fulfilled with a new
label.

- **Scenario: Relabel**
  - WHEN the owner cancels a GLS fulfillment and fulfills the order again
  - THEN the first parcel is deleted at GLS, its PDF is gone, and the new
    fulfillment has a new parcel number

### Status polling

Every 10 minutes the worker process SHALL poll open parcels of this GLS mode
(`gls_parcel` rows not deleted at GLS, fulfillment not `Delivered`/`Cancelled`)
through `GetParcelListStatuses` (at most 100 parcel numbers per call,
`LanguageIsoCode: HU`; a not-yet-handed-over parcel answers error 26 and is
skipped quietly). The poll moves only the fulfillment — Vendure moves the
order — from the parcel's full status history:

- handed over (status 1) SHALL mark the fulfillment `Shipped` and email the
  buyer in the order's own language (checkout language recorded at placement;
  Hungarian for orders placed before the record) the parcel number and tracking
  link `https://gls-group.eu/HU/en/parcel-tracking?match=<csomagszám>`; with a
  recorded pickup point the shipped email also names it (name, street with
  house number, city). This also happens for a problem or arrival parcel
  already handed over; never for a parcel the history marks delivered.
- arrival at the pickup point (55 delivered at ParcelShop, 56 stored in
  ParcelShop, 97 placed in parcellocker) SHALL email the buyer once per parcel
  in the order's own language — naming the pickup point from the order's
  snapshot (name, street with house number, city; a 0–24 hint for a locker),
  asking them to bring the pickup code and an ID, GLS's own notification naming
  the code's details — and record a private order note. It moves nothing: the
  parcel is already `Shipped` (or the pre-handover transition above marks it
  so). A later arrival status never repeats the email.
- delivered (5/54/58/92; 59 the parcelshop pickup, a point parcel's delivery)
  SHALL mark the fulfillment `Delivered` — Vendure closes the order — and drop
  the stored label PDF, once authorized and settled payments cover the total.
  GLS delivers utánvét only against courier collection, so for a deposit-bearing
  utánvét order delivery is the remainder's payment: the poll first records it
  — a settled `cod-remainder` payment of the outstanding total (the amount the
  label collected), parcel number as transaction id, `role: "remainder"` —
  through the settle-on-delivery leg into `PaymentSettled` (the végszámla
  fires), then closes the order ([order-lifecycle spec](order-lifecycle.md)).
  Any other order whose payments do not cover holds in `Shipped`, logged.
- problem status (16 no cash, 17 refused, 20 address problem, 23/40 returned,
  57 pickup point's maximum storage time exceeded, 401/402/404 parcellocker
  capacity, oversize and technical problems) SHALL email the owner (channel's
  notification address) once per distinct problem code — a new code notifies
  again, the same code never repeats — and record a private order note. A
  refused or unpaid COD parcel never reaches "delivered": these statuses report
  the refusal. A parcel returned to sender (23/40) additionally moves a
  `Shipped` order to custom `Returned` — the automatic act stops at the flag;
  the owner's exits (cancel, or re-fulfill back to `Shipped`) are manual
  ([order-lifecycle spec](order-lifecycle.md)).
- statuses after the latest delivery or problem (transit noise) SHALL NOT
  change the verdict; a delivery anywhere in the history wins over an earlier
  problem (re-attempt succeeded), and so does an arrival after an earlier
  problem (locker full, then took the parcel); an arrival after a delivery
  changes nothing, while a problem after a delivery or arrival is reported (the
  parcel no longer waits at the point).

The verdict SHALL be a pure decision over date-ordered history (integer status
codes matched numerically so zero-padded wire strings like `"01"` and `"05"`
match `"1"` and `"5"`). The poll SHALL NOT retry a failed call beyond the next
scheduled run, and SHALL alert the owner — CCing global settings' maintainer
email (`maintainerEmail`, fallback `MAINTAINER_EMAIL`) when configured — with a
private order note when tied to a parcel:

- after 3 consecutive failed `GetParcelListStatuses` polls (e.g. expired
  credentials, sustained outage, schema drift), once until a poll succeeds
  again;
- on per-parcel GLS errors other than error 26, once per distinct error code;
- on fulfillment transition failures, once per target state;
- when a parcel has statuses outside known pre-handover codes (`51`, `86`) that
  produce no status decision, once per set of unexpected codes.

- **Scenario: Utánvét delivered**
  - WHEN GLS reports a utánvét parcel delivered while payments cover only the
    deposit
  - THEN the poll records the remainder as a `cod-remainder` payment with the
    parcel number, the order settles (végszámla), fulfillment and order are
    `Delivered`, and the PDF is dropped — whether already `Shipped` or first
    seen on delivery
- **Scenario: The English order's shipped email**
  - WHEN GLS hands over the parcel of an order placed through English checkout
  - THEN the shipped email is the English variant (subject and body), with the
    same parcel number and tracking link
- **Scenario: Refused parcel**
  - WHEN GLS reports status 17 after hand-over
  - THEN the buyer got the shipped email (the parcel did travel), the owner
    gets one problem email for code 17 with GLS's description, and the order
    carries a private note; a later status 23 emails again
- **Scenario: Ready for pickup, once**
  - WHEN a point parcel's history reaches the pickup point (1 then 55, later 56)
  - THEN the buyer got exactly one ready-for-pickup email in the order's
    language naming the recorded point, the order carries a private note, and
    the fulfillment stays Shipped
- **Scenario: Point parcel picked up**
  - WHEN GLS reports 59 after the arrival
  - THEN fulfillment and order are Delivered and the PDF is dropped — point
    orders are prepaid, so no remainder is recorded
- **Scenario: Storage time exceeded**
  - WHEN GLS reports 57 after an arrival
  - THEN the owner gets one problem email for 57 (a later 23 emails again) and
    the return moves a Shipped order to Returned
- **Scenario: Home parcels unaffected**
  - WHEN a home-delivery parcel reports only home-delivery and transit codes
  - THEN its verdicts are unchanged — point statuses never override a delivery
    or reported problem
