# Magyar Posta (dummy delivery)

Hungarian law requires offering Magyar Posta as a delivery option. It is a
dummy: the HU storefront checkout offers it (prepaid only, no COD), the order
gets no fulfillment of its own, and the buyer gets no extra Magyar Posta email.
The owner gets one email at placement and does the rest by hand: asks the buyer
whether to continue with GLS or cancel, then either changes the order's shipping
method to the matching GLS one via the dashboard's order modification, or
cancels (and refunds whatever was paid, per the
[order-lifecycle spec](order-lifecycle.md)).

## The delivery method

The system SHALL seed `posta` at backend start if missing (like every method,
[order-submission spec](order-submission.md)):

| Code    | Name (hu)                    | Price (Ft, gross) | `requiresAddress` | `requiresPickupPoint` | `deposit` |
| ------- | ---------------------------- | ----------------- | ----------------- | --------------------- | --------- |
| `posta` | Magyar Posta házhozszállítás | 10 000            | true              | false                 | 0         |

The method is prepaid only: `deposit` is 0, so the order is a full-prepay
arrangement ([order-lifecycle spec](order-lifecycle.md)) whatever the buyer's
payment choice. Its price stands even though delivery ends up on GLS; the
free-shipping promotion applies like any method. The EUR storefront never sees
it: seeded into the HU storefront channel only. The checkout does not disclose
the GLS substitution: the method's description is empty and nothing on the site
explains it; the buyer learns from the owner.

## No fulfillment

The `posta` fulfillment handler SHALL refuse every fulfillment attempt — with a
Hungarian reason naming the two exits (change the shipping method to the
matching GLS one with the buyer's agreement, or cancel the order) — and create
nothing. The GLS handler refuses a `posta` order too (not a GLS delivery
method, [gls-labels spec](gls-labels.md)): only after the owner changes the
method is the order fulfillable, then labelled and tracked like any GLS order.

- **Scenario: The posta handler refuses**
  - WHEN the owner attempts fulfillment with the `posta` handler
  - THEN no fulfillment is created and the refusal names the exits
- **Scenario: The GLS handler refuses too**
  - WHEN the owner attempts the `gls` handler on a `posta` order
  - THEN the refusal is the GLS one (not a GLS-delivery order), nothing created
    at GLS
- **Scenario: The switched order is an ordinary GLS order**
  - WHEN the owner records payment on a switched (GLS-method) order and
    fulfills it
  - THEN the parcel is created and tracked as for any `gls-elore-utalas` order

## The owner's email

When a `posta` order is placed, the owner SHALL get one Hungarian email (the
order's origin domain's sender and brand) with the order code, buyer's name and
email, chosen method and its price, order total, and the two exits — offer the
GLS switch (the modification's shipping-method change; buyer pays the corrected
total) or cancel. It fires once, at placement; every other placed order (method
not `posta`) sends only the usual emails.

- **Scenario: The posta order's owner email**
  - WHEN a `posta` order is placed
  - THEN the owner gets the Magyar Posta email alongside the usual confirmation
    and notification emails, naming buyer, method, totals and the two exits
- **Scenario: Other orders are unaffected**
  - WHEN a GLS or pickup order is placed
  - THEN no Magyar Posta email goes out

## The switch

The owner changes the shipping method through the dashboard's order
modification. The lifecycle allows `ArrangingPayment → Modifying`
([order-lifecycle spec](order-lifecycle.md)) exactly for this: the switch
happens while unpaid, so the modification lowers the total without a refund and
the buyer pays the corrected total. Inside the modification the only way back
is the entry state (`ArrangingPayment`), never the deposit branch. A payment
recorded after the switch settles the corrected total; a fully paid order's
switch instead refunds the shipping difference (the order-lifecycle spec's
decrease rules) — the owner's choice.

- **Scenario: The switch on the unpaid order**
  - WHEN the owner opens a modification on a `posta` order still in
    `ArrangingPayment` and sets shipping to `gls-elore-utalas`
  - THEN shipping and total are recalculated (no refund asked), the order
    returns to `ArrangingPayment`, and a later payment records the corrected
    total
- **Scenario: The way back is guarded**
  - WHEN the switched modification is left for `DepositPaid`
  - THEN the transition is refused (entered from `ArrangingPayment`)

Documents follow the money: a demand instrument fired at placement carries the
posta total, so completing the switch in `ArrangingPayment` withdraws the stale
díjbekérő, issues a fresh one for the updated total and arrangement, and
re-sends the transfer-details email (`reissue-dijbekero`); a switch after
settlement fires the refund's helyesbítő számla like any decrease
([order-lifecycle spec](order-lifecycle.md)).
