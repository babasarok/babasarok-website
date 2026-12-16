import { modificationSettled } from "../order-lifecycle/modification-settlement";

/**
 * The modification facts behind the two buyer emails' triggers, read-only
 * against the order-lifecycle gate's settled/unsettled semantics.
 */
export interface StayModification {
  priceChange: number;
  hasPayment: boolean;
  hasRefund: boolean;
  paymentAmount: number;
}

export interface StayFacts {
  modifications: StayModification[];
  paid: number;
  orderTotal: number;
}

/**
 * The "additional payment required" email: an owner-driven raise leaves the
 * increase unsettled at the `Modifying → ArrangingAdditionalPayment`
 * transition. The GLS machine hop carries no modification at all, and an
 * increase already paid through its modification never fires.
 */
export function additionalPaymentUpdateWanted(stay: StayFacts): boolean {
  return unsettledIncrease(stay).length > 0;
}

/**
 * The "COD remainder updated" email: the stay raised the total without the
 * raise being paid, so the courier collects more. An increase paid online
 * leaves the remainder unchanged, and a decrease lowers it — neither fires.
 */
export function codRemainderUpdateWanted(stay: StayFacts): boolean {
  return stayNetIncrease(stay) > 0;
}

export function unsettledIncrease(stay: StayFacts): StayModification[] {
  return stay.modifications.filter(
    (modification) =>
      modification.priceChange > 0 &&
      !modificationSettled(
        {
          priceChange: modification.priceChange,
          hasPayment: modification.hasPayment,
          hasRefund: modification.hasRefund,
        },
        stay.paid,
        stay.orderTotal
      )
  );
}

function stayNetIncrease(stay: StayFacts): number {
  return stay.modifications.reduce(
    (sum, modification) => sum + modification.priceChange - modification.paymentAmount,
    0
  );
}
