# Magyar Posta (dummy delivery)

Hungarian law requires offering Magyar Posta. It is a dummy: HU storefront
checkout offers it (prepaid only, no COD); order gets no fulfillment; buyer gets
no extra Magyar Posta email. Owner gets one email at placement and does rest by
hand: asks buyer whether order continues with GLS or is cancelled, then either
changes shipping method to matching GLS one via dashboard order modification, or
cancels (and refunds whatever was paid, per
[order-lifecycle spec](order-lifecycle.md)).

## The delivery method

Seed `posta` at backend start if missing (like every method,
[order-submission spec](order-submission.md)):

| Code    | Name (hu)                    | Price (Ft, gross) | `requiresAddress` | `requiresPickupPoint` | `deposit` |
| ------- | ---------------------------- | ----------------- | ----------------- | --------------------- | --------- |
| `posta` | Magyar Posta házhozszállítás | 10 000            | true              | false                 | 0         |

- Prepaid only: `deposit` 0 → full-prepay arrangement
  ([order-lifecycle spec](order-lifecycle.md)) whatever buyer's payment choice.
- Price stands even though delivery ends up on GLS; free-shipping promotion
  applies like any method.
- EUR storefront never sees it: seeded into HU storefront channel only.
- Checkout does not disclose GLS substitution: method description empty; nothing
  on site explains it; buyer learns from owner.

## No fulfillment

- `posta` fulfillment handler SHALL refuse every fulfillment attempt — Hungarian
  reason naming two exits (change shipping method to matching GLS one with
  buyer's agreement, or cancel) — and create nothing.
- GLS handler refuses `posta` order too (not GLS delivery method,
  [gls-labels spec](gls-labels.md)): only after owner changes method is order
  fulfillable, then labelled/tracked like any GLS order.

- **Scenario: The posta handler refuses** — WHEN owner attempts fulfillment with
  `posta` handler → no fulfillment created; refusal names exits.
- **Scenario: The GLS handler refuses too** — WHEN owner attempts `gls` handler
  on `posta` order → GLS refusal (not a GLS-delivery order); nothing at GLS.
- **Scenario: The switched order is an ordinary GLS order** — WHEN owner records
  payment on switched (GLS-method) order and fulfills → parcel created/tracked
  as any `gls-elore-utalas` order.

## The owner's email

When `posta` order placed, owner SHALL get one Hungarian email (order's origin
domain's sender + brand) with order code, buyer's name + email, chosen method +
price, order total, and two exits — offer GLS switch (modification's
shipping-method change; buyer pays corrected total) or cancel. Fires once at
placement; every other placed order (method not `posta`) sends only usual emails.

- **Scenario: The posta order's owner email** — WHEN `posta` order placed →
  owner gets Magyar Posta email alongside usual confirmation + notification
  emails, naming buyer, method, totals, two exits.
- **Scenario: Other orders are unaffected** — WHEN GLS or pickup order placed →
  no Magyar Posta email.

## The switch

- Owner changes shipping method via dashboard order modification. Lifecycle
  allows `ArrangingPayment → Modifying`
  ([order-lifecycle spec](order-lifecycle.md)) exactly for this: switch while
  unpaid, so modification lowers total without refund; buyer pays corrected
  total.
- Inside modification only way back is entry state (`ArrangingPayment`), never
  deposit branch.
- Payment after switch settles corrected total; fully paid order's switch instead
  refunds shipping difference (order-lifecycle decrease rules) — owner's choice.
- Documents follow money: demand instrument fired at placement carries posta
  total, so completing switch in `ArrangingPayment` withdraws stale díjbekérő,
  issues fresh one for updated total/arrangement, re-sends transfer-details email
  (`reissue-dijbekero`); switch after settlement fires refund's helyesbítő
  számla like any decrease ([order-lifecycle spec](order-lifecycle.md)).

- **Scenario: The switch on the unpaid order** — WHEN owner opens modification on
  `posta` order still in `ArrangingPayment` and sets shipping to
  `gls-elore-utalas` → shipping + total recalculated (no refund asked); order
  returns to `ArrangingPayment`; later payment records corrected total.
- **Scenario: The way back is guarded** — WHEN switched modification is left for
  `DepositPaid` → transition refused (entered from `ArrangingPayment`).
