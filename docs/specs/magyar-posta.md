# Magyar Posta (dummy delivery)

Hungarian law requires offering Magyar Posta as a delivery option. It is a
dummy: the checkout offers it (the HU storefront, prepaid only — no COD), the
order it produces has no fulfillment of its own, and the buyer gets no extra
Magyar Posta email. The owner gets one email at placement and does the rest by hand:
she asks the buyer whether the order continues with GLS or is cancelled, then
either changes the order's shipping method to the matching GLS one through
the dashboard's order modification, or cancels (and refunds whatever was
paid, per the [order-lifecycle spec](order-lifecycle.md)).

## The delivery method

The system SHALL seed a `posta` shipping method at backend start if missing
(like every method, [order-submission spec](order-submission.md)):

| Code    | Name (hu)                    | Price (Ft, gross) | `requiresAddress` | `requiresPickupPoint` | `deposit` |
| ------- | ---------------------------- | ----------------- | ----------------- | --------------------- | --------- |
| `posta` | Magyar Posta házhozszállítás | 10 000            | true              | false                 | 0         |

The method is prepaid only: its `deposit` is 0, so the order is a full-prepay
arrangement ([order-lifecycle spec](order-lifecycle.md)) whatever the
buyer's payment choice. Its own price stands even though delivery ends up on
GLS; the free-shipping promotion applies to it like to any method. The EUR
storefront never sees it: it is seeded into the HU storefront channel only.

The checkout does not disclose the GLS substitution: the method's
description is empty and nothing on the site explains it. The buyer learns
of the switch from the owner.

## No fulfillment

The `posta` fulfillment handler SHALL refuse every fulfillment attempt —
with a Hungarian reason naming the two exits (change the order's shipping
method to the matching GLS one with the buyer's agreement, or cancel the
order) — and create nothing. The GLS handler refuses a `posta` order too
(its delivery method is not a GLS one, [gls-labels
spec](gls-labels.md)): only an order whose method the owner already changed
is fulfillable, and then it labels and tracks like any GLS order.

- **Scenario: The posta handler refuses**
  - WHEN the owner attempts a fulfillment with the `posta` handler
  - THEN no fulfillment is created and the refusal names the exits
- **Scenario: The GLS handler refuses too**
  - WHEN the owner attempts the `gls` handler on a `posta` order
  - THEN the refusal is the GLS one (not a GLS-delivery order), nothing is
    created at GLS
- **Scenario: The switched order is an ordinary GLS order**
  - WHEN the owner records the payment on a switched (GLS-method) order and
    fulfills it
  - THEN the parcel is created and tracked exactly as any `gls-elore-utalas`
    order's

## The owner's email

When a `posta` order is placed, the owner SHALL get one Hungarian email (the
order's origin domain's sender and brand) with the order code, the buyer's
name and email, the chosen method and its price, the order total, and the
two exits — offer the GLS switch (the modification's shipping-method change;
the buyer pays the corrected total) or cancel the order. It fires once, at
placement, and every other placed order (its method not `posta`) sends the
usual emails only.

- **Scenario: The posta order's owner email**
  - WHEN a `posta` order is placed
  - THEN the owner gets the Magyar Posta email alongside the usual
    confirmation and notification emails, naming the buyer, the method, the
    totals and the two exits
- **Scenario: Other orders are unaffected**
  - WHEN a GLS or pickup order is placed
  - THEN no Magyar Posta email goes out

## The switch

The owner changes the shipping method through the dashboard's order
modification. The lifecycle order process allows `ArrangingPayment →
Modifying` ([order-lifecycle spec](order-lifecycle.md)) exactly for this:
the switch happens while the order is unpaid, so the modification lowers the
total without a refund and the buyer pays the corrected total. Inside the
modification the only way back is the state it was entered from
(`ArrangingPayment`), never the deposit branch. A payment recorded after the
switch settles the corrected total; a fully paid order's switch instead
refunds the shipping difference (the [order-lifecycle
spec](order-lifecycle.md)'s decrease rules) — the owner's choice of order.

- **Scenario: The switch on the unpaid order**
  - WHEN the owner opens a modification on a `posta` order still in
    `ArrangingPayment` and sets the shipping method to `gls-elore-utalas`
  - THEN the order's shipping and total are recalculated (no refund asked),
    the order returns to `ArrangingPayment`, and a later payment records the
    corrected total
- **Scenario: The way back is guarded**
  - WHEN the switched modification is left for `DepositPaid`
  - THEN the transition is refused (the modification was entered from
    `ArrangingPayment`)

The documents follow the order's money as always: a demand instrument fired
at placement carries the posta total, so completing the switch in
`ArrangingPayment` withdraws the stale díjbekérő, issues a fresh díjbekérő
for the updated total and arrangement, and re-sends the transfer-details
email automatically (`reissue-dijbekero`); a switch after settlement
fires the refund's helyesbítő számla like any decrease
([order-lifecycle spec](order-lifecycle.md)).
