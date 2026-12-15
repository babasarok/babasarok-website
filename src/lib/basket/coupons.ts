import type { Order } from "./schemas";

export interface CouponDiscount {
  code: string;
  amountWithTax: number;
}

export interface SummaryDiscount {
  key: string;
  code: string | null;
  label: string;
  amountWithTax: number;
}

function couponCodeBySource(order: Order): Map<string, string> {
  const codeBySource = new Map<string, string>();

  for (const promotion of order.promotions) {
    if (promotion.couponCode === null || promotion.couponCode.trim() === "") {
      continue;
    }

    codeBySource.set(`PROMOTION:${promotion.id}`, promotion.couponCode);
  }

  return codeBySource;
}

/**
 * The discount each applied coupon code contributed: the order's discounts
 * whose adjustment source names the coupon's promotion (Vendure distributes
 * an order-level promotion onto the lines, so `subTotalWithTax` already
 * includes these amounts). Every applied code gets an entry, 0 when its
 * promotion produced no discount.
 */
export function couponDiscounts(order: Order): CouponDiscount[] {
  const codeBySource = couponCodeBySource(order);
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

/**
 * Every non-set, non-shipping promotion discount applied to the order's lines,
 * grouped by promotion source. Shipping discounts live on shipping lines and
 * are excluded; set discounts are shown separately as set chips.
 */
export function summaryDiscounts(order: Order): SummaryDiscount[] {
  const setSources = new Set((order.setDiscounts ?? []).map((set) => `PROMOTION:${set.groupId}`));
  const codeBySource = couponCodeBySource(order);
  const grouped = new Map<string, { label: string; amountWithTax: number }>();

  for (const line of order.lines) {
    for (const discount of line.discounts) {
      if (setSources.has(discount.adjustmentSource)) {
        continue;
      }

      const existing = grouped.get(discount.adjustmentSource);

      if (existing) {
        existing.amountWithTax += discount.amountWithTax;
        continue;
      }

      grouped.set(discount.adjustmentSource, {
        label: discount.description,
        amountWithTax: discount.amountWithTax,
      });
    }
  }

  const rows: SummaryDiscount[] = [];

  for (const [source, entry] of grouped) {
    if (entry.amountWithTax === 0) {
      continue;
    }

    rows.push({
      key: source,
      code: codeBySource.get(source) ?? null,
      label: entry.label,
      amountWithTax: entry.amountWithTax,
    });
  }

  return rows;
}

export function subtotalBeforeDiscounts(order: Order): number {
  const discounted = summaryDiscounts(order).reduce(
    (total, discount) => total + discount.amountWithTax,
    0
  );

  return order.subTotalWithTax - discounted;
}

export function isCouponEffective(order: Order, code: string): boolean {
  const sources = new Set(
    order.promotions
      .filter((promotion) => promotion.couponCode === code)
      .map((promotion) => `PROMOTION:${promotion.id}`)
  );

  if (sources.size === 0) {
    return false;
  }

  for (const discount of order.discounts) {
    if (sources.has(discount.adjustmentSource) && discount.amountWithTax !== 0) {
      return true;
    }
  }

  for (const line of order.lines) {
    for (const discount of line.discounts) {
      if (sources.has(discount.adjustmentSource) && discount.amountWithTax !== 0) {
        return true;
      }
    }
  }

  for (const shippingLine of order.shippingLines) {
    for (const discount of shippingLine.discounts ?? []) {
      if (sources.has(discount.adjustmentSource) && discount.amountWithTax !== 0) {
        return true;
      }
    }
  }

  return false;
}

export function shippingDiscountLabels(order: Order): string[] {
  const labels: string[] = [];

  for (const shippingLine of order.shippingLines) {
    for (const discount of shippingLine.discounts ?? []) {
      if (discount.amountWithTax < 0 && discount.description.trim() !== "") {
        labels.push(discount.description);
      }
    }
  }

  return [...new Set(labels)];
}
