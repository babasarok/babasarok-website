import type { Order } from "./schemas";

export interface CouponDiscount {
  code: string;
  amountWithTax: number;
}

/**
 * The discount each applied coupon code contributed: the order's discounts
 * whose adjustment source names the coupon's promotion (Vendure distributes
 * an order-level promotion onto the lines, so `subTotalWithTax` already
 * includes these amounts). Every applied code gets an entry, 0 when its
 * promotion produced no discount.
 */
export function couponDiscounts(order: Order): CouponDiscount[] {
  const codeBySource = new Map<string, string>();

  for (const promotion of order.promotions) {
    if (promotion.couponCode === null) {
      continue;
    }

    codeBySource.set(`PROMOTION:${promotion.id}`, promotion.couponCode);
  }

  const amounts = new Map<string, number>();

  for (const discount of order.discounts) {
    const code = codeBySource.get(discount.adjustmentSource);

    if (code === undefined) {
      continue;
    }

    amounts.set(code, (amounts.get(code) ?? 0) + discount.amountWithTax);
  }

  return order.couponCodes.map((code) => ({
    code,
    amountWithTax: amounts.get(code) ?? 0,
  }));
}

export function subtotalBeforeCoupons(order: Order): number {
  const discounted = couponDiscounts(order).reduce(
    (total, coupon) => total + coupon.amountWithTax,
    0
  );

  return order.subTotalWithTax - discounted;
}
