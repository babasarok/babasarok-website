# GLS labels

Lets the owner create the GLS parcel label for a placed order from the
dashboard, through Vendure's native fulfillment ("Fulfill order") with the
`gls` fulfillment handler, against the MyGLS API
([ADR 0020](../adr/0020-gls-labels-via-mygls-api.md)). Tracking the parcel
afterwards (shipped/delivered, the pickup-point arrival, problem statuses, the
buyer's "shipped" and "ready for pickup" emails) is the polling worker's,
added in ADR 0020's S3.

## Requirements

### Label creation

The GLS delivery methods (`gls-elore-utalas`, `gls-utanvet`, and the EUR
channel's `gls-sk-home` — the Slovak home delivery, prepaid only,
[ADR 0022](../adr/0022-channel-per-market-rollout.md) M8) SHALL use the
`gls` fulfillment handler, so the dashboard preselects it when the owner
fulfills such an order. Every method labels under the one Hungarian GLS
account — the shop ships from Hungary, Slovak destinations included
([ADR 0020](../adr/0020-gls-labels-via-mygls-api.md)'s single-account
amendment). Fulfilling SHALL create one GLS parcel for the whole
order: the parcel's number becomes the fulfillment's tracking code, its
method is `GLS`, and the order code is the parcel's client reference and the
content printed on the label. The delivery address is the order's shipping
address — the house number rides `streetLine2` and is split into GLS's
numeric house number and the rest ("12/A" → 12 + "/A") — and the recipient's
phone (the address's, else the customer's) and email go to GLS as the
delivery contact. The sender is the global settings' **GLS feladó** setting
— one pickup address for every channel.

The handler SHALL refuse, with a Hungarian reason shown as the fulfillment
error and nothing created at GLS, when:

- the order's delivery method is not a GLS one;
- the order already has a non-cancelled GLS fulfillment (GLS itself would
  create a second parcel);
- the order is a deposit-bearing utánvét order whose deposit is not yet
  recorded (the order still in `ArrangingPayment`) — without it the courier
  would collect the deposit too, breaking the deposit-now,
  rest-at-handover promise (the
  [order-lifecycle spec](order-lifecycle.md));
- the fulfillment does not cover every line in full;
- the shipping address lacks the name, street, city, postal code or country
  (the reason names the missing parts);
- the global settings' GLS sender is incomplete (the reason names the
  missing parts and where to fill them in).

Label creation SHALL never be retried automatically. When GLS does not
answer, the reason warns that the parcel may still exist and to check MyGLS
(by the order code) before trying again.

- **Scenario: Prepaid order**
  - WHEN the owner records the bank transfer on a `gls-elore-utalas` order
    and fulfills it
  - THEN the fulfillment carries the parcel number as its tracking code and
    the label collects no cash
- **Scenario: Utánvét order**
  - WHEN a `gls-utanvet` order is fulfilled after its deposit is recorded
  - THEN the label collects the outstanding total (the remainder after the
    deposit), in the order's currency, with the order code as the COD
    reference; a fully paid order collects nothing
- **Scenario: Utánvét order before its deposit**
  - WHEN a deposit-bearing `gls-utanvet` order still in `ArrangingPayment`
    is fulfilled
  - THEN the fulfillment is refused with the deposit named, nothing created
    at GLS
- **Scenario: Partial fulfillment**
  - WHEN the owner fulfills only some of an order's items with the `gls`
    handler
  - THEN the fulfillment is refused and no parcel is created
- **Scenario: Slovak order**
  - WHEN a `gls-sk-home` order with a Slovak delivery address is fulfilled
  - THEN the parcel is created under the Hungarian account with the Slovak
    address, collects no cash, and the fulfillment carries the parcel
    number as its tracking code

### Parcel shop delivery

The `gls-csomagpont` method SHALL label the parcel to the buyer's chosen
pickup point (the order's recorded `pickupPoint` snapshot) through GLS's PSD
(Parcel Shop Delivery) service: the parcel carries the point's GLS
identifier as the service's drop-off id, and the delivery address is the
point's own address (name, street, house number, city, postal code, country
from the snapshot). The buyer is only the parcel's contact — their name (the
recipient the shipping address carries, else the customer's own, composed
surname first), their phone (the address's, else the customer's) and their
email. Point orders carry no shipping address, so the buyer's checkout
contact details reach GLS from the customer. PSD makes the contact name and
phone mandatory: when the buyer's data lacks one, the handler refuses. The
buyer's own (empty) shipping address never enters a point parcel, and the
`FinalDeliveryAddress` backup service is not used.

Point orders are prepaid only: the label never collects cash, whatever the
order's payments. The label-creation refusals, the one-parcel-per-order rule
and the never-retried-automatically rule carry over from home delivery.
Beyond those, the handler SHALL refuse, with a Hungarian reason shown as the
fulfillment error and nothing created at GLS, when:

- the order has no pickup point recorded (the buyer's choice is missing);
- the recorded point is incomplete — its GLS identifier, name, street, city,
  postal code or country is missing (the reason names the missing parts);
- the buyer's contact is incomplete — the GLS-required name or phone is
  missing from both the shipping address and the customer (the reason names
  the missing parts).

- **Scenario: Prepaid point order**
  - WHEN the owner records the payment on a `gls-csomagpont` order and
    fulfills it
  - THEN the parcel is created for the chosen point's GLS identifier with
    the point's address as the delivery address and the buyer as the
    contact, and the label collects no cash
- **Scenario: Point order without a chosen point**
  - WHEN a `gls-csomagpont` order without a recorded pickup point is
    fulfilled
  - THEN the fulfillment is refused, naming the missing csomagpont, nothing
    created at GLS
- **Scenario: Incomplete point snapshot**
  - WHEN the recorded pickup point lacks one of its required parts
  - THEN the fulfillment is refused, naming the missing parts, nothing
    created at GLS
- **Scenario: Home orders unaffected**
  - WHEN a home-delivery GLS order is fulfilled
  - THEN the parcel labels to the order's shipping address exactly as
    before, even when a pickup point is recorded on the order

### Label file

The label PDF SHALL be stored privately at creation (GLS hands it out only
once) and served only through the admin API's `glsLabel(fulfillmentId)` to
admins who may read orders. It SHALL be dropped when the fulfillment is
cancelled or when the parcel is delivered; afterwards `glsLabel` returns
nothing and reprints go through MyGLS.

### Cancellation

Cancelling a GLS fulfillment SHALL delete the parcel at GLS first. When GLS
refuses (e.g. the parcel was already handed over), the cancellation SHALL be
blocked with GLS's reason. A parcel already gone at GLS (deleted in MyGLS)
does not block it. A parcel created in another GLS environment (e.g. a live
parcel in a preview's copy of the production database) SHALL NOT be deleted
from this one; its cancellation is blocked with that reason. After a
cancellation the order can be fulfilled with a new label.

- **Scenario: Relabel**
  - WHEN the owner cancels a GLS fulfillment and fulfills the order again
  - THEN the first parcel is deleted at GLS, its PDF is gone, and the new
    fulfillment has a new parcel number

### Status polling

Every 30 minutes, in the worker process, the open parcels of this GLS mode
(`gls_parcel` rows not deleted in GLS, fulfillment not `Delivered`/`Cancelled`)
SHALL be polled through `GetParcelListStatuses` (at most 100 parcel numbers per
call, `LanguageIsoCode: HU`; a not-yet-handed-over parcel answers error 26 and
is skipped quietly). The poll moves only the fulfillment — Vendure moves the
order — from the parcel's full status history:

- handed over (status 1) SHALL mark the fulfillment `Shipped` and email the
  buyer in the order's own language (the checkout's language recorded at
  placement; Hungarian for orders placed before the record) the parcel
  number and the tracking link
  `https://gls-group.eu/HU/en/parcel-tracking?match=<csomagszám>`; when the
  order carries a recorded pickup point, the shipped email also names it
  (name, street with the house number, city). The transition also happens
  for a problem or arrival parcel that was already handed over; it never
  happens for a parcel the history marks delivered.
- an arrival at the pickup point (55 delivered at the ParcelShop, 56 stored
  in the ParcelShop, 97 placed in a parcellocker) SHALL email the buyer once
  per parcel in the order's own language — naming the pickup point from the
  order's recorded snapshot (name, street with the house number, city; a
  0–24 hint for a locker) and asking them to bring the pickup code and an
  ID, GLS's own notification naming the code's details — and record a
  private note on the order. It moves nothing: the parcel is already
  `Shipped` (or the pre-handover transition above marks it so). A later
  arrival status never repeats the email.
- delivered (5/54/58/92; 59 the parcelshop pickup, a point parcel's
  delivery) SHALL mark the fulfillment `Delivered` — Vendure
  closes the order — and drop the stored label PDF, once the order's
  authorized and settled payments cover its total. GLS delivers a utánvét
  parcel only against the courier's collection, so for a deposit-bearing
  utánvét order the delivery is the remainder's payment: the poll first
  records it — a settled `cod-remainder` payment of the outstanding total
  (the amount the label collected), the parcel number as its transaction
  id, `role: "remainder"` — through the settle-on-delivery leg into
  `PaymentSettled` (the végszámla fires), then closes the order (the
  [order-lifecycle spec](order-lifecycle.md)). Any other order its payments
  do not cover holds in `Shipped`, logged.
- a problem status (16 no cash, 17 refused, 20 address problem, 23/40
  returned, 57 the pickup point's maximum storage time exceeded, 401/402/404
  parcellocker capacity, oversize and technical problems) SHALL email the
  owner (the channel's notification address) once
  per distinct problem code — a new code notifies again, the same code never
  repeats — and record a private note on the order. A refused or unpaid COD
  parcel never reaches "delivered": the refusal path is what these statuses
  report. A parcel returned to the sender (23/40) additionally moves a
  `Shipped` order to the custom `Returned` state — the automatic act stops
  at the flag; the owner's exits (cancel, or re-fulfill back to `Shipped`)
  are manual ([order-lifecycle spec](order-lifecycle.md)).
- statuses after the latest delivery or problem (transit noise) SHALL NOT
  change the verdict; a delivery anywhere in the history wins over an earlier
  problem (the re-attempt succeeded), and so does an arrival after an earlier
  problem (the locker was full, then took the parcel); an arrival after a
  delivery changes nothing, while a problem after a delivery or an arrival is
  reported (the parcel no longer waits at the point).

The verdict SHALL be a pure decision over the date-ordered history (integer
status codes matched numerically so zero-padded wire strings such as `"01"` and
`"05"` match `"1"` and `"5"`). The poll SHALL NOT retry on a failed call beyond
the next scheduled run, and SHALL alert the owner — CCing the global settings'
maintainer email (`maintainerEmail`, falling back to `MAINTAINER_EMAIL`) when
configured — with a private order note when tied to a parcel:

- after 3 consecutive failed `GetParcelListStatuses` polls (e.g. expired
  credentials, sustained outage, schema drift), once until a poll succeeds
  again;
- on per-parcel GLS errors other than error 26, once per distinct error code;
- on fulfillment transition failures, once per target state;
- when a parcel has statuses outside the known pre-handover codes (`51`, `86`)
  that still produce no status decision, once per set of unexpected codes.

- **Scenario: Utánvét delivered**
  - WHEN GLS reports a utánvét parcel delivered while the order's payments do
    not cover the total (only the deposit is recorded)
  - THEN the poll records the remainder as a `cod-remainder` payment with the
    parcel number, the order settles (végszámla), the fulfillment and the
    order are `Delivered`, and the PDF is dropped — whether the order was
    already `Shipped` or the first poll sees the delivery
- **Scenario: The English order's shipped email**
  - WHEN GLS hands over the parcel of an order placed through the English
    checkout
  - THEN the buyer's shipped email is the English variant (subject and
    body), with the same parcel number and tracking link
- **Scenario: Refused parcel**
  - WHEN GLS reports status 17 after hand-over
  - THEN the buyer got the shipped email (the parcel did travel), the owner
    gets one problem email for code 17 with GLS's description, and the order
    carries a private note; a later status 23 emails again
- **Scenario: Ready for pickup, once**
  - WHEN a point parcel's history reaches the pickup point (1 then 55, later
    also 56)
  - THEN the buyer got exactly one ready-for-pickup email in the order's
    language, naming the recorded point, the order carries a private note,
    and the fulfillment stays Shipped
- **Scenario: Point parcel picked up**
  - WHEN GLS reports 59 after the arrival
  - THEN the fulfillment and the order are Delivered and the PDF is dropped
    — point orders are prepaid, so no remainder is recorded
- **Scenario: Storage time exceeded**
  - WHEN GLS reports 57 after an arrival
  - THEN the owner gets one problem email for 57 (a later 23 emails again)
    and the return moves a Shipped order to Returned
- **Scenario: Home parcels unaffected**
  - WHEN a home-delivery parcel reports only home-delivery and transit codes
  - THEN its verdicts are exactly as before — the point statuses never
    override a delivery or a reported problem
