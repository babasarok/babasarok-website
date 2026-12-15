export interface PromotionUsageCustomerInput {
  firstName?: string | null;
  lastName?: string | null;
  emailAddress?: string | null;
}

export interface PromotionUsageOrderInput {
  id: string | number;
  code: string;
  state: string;
  orderPlacedAt?: Date | null;
  createdAt: Date;
  currencyCode: string;
  totalWithTax: number;
  customer?: PromotionUsageCustomerInput | null;
}

export interface PromotionUsageOrderRecord {
  id: string;
  code: string;
  state: string;
  orderPlacedAt: Date | null;
  createdAt: Date;
  customerName: string | null;
  currencyCode: string;
  totalWithTax: number;
  countsTowardLimit: boolean;
}

export interface PromotionUsageSummary {
  usedCount: number;
  usageLimit: number | null;
  remainingCount: number | null;
  orders: PromotionUsageOrderRecord[];
}

export function doesOrderCountTowardPromotionLimit(state: string): boolean {
  return state !== "Cancelled" && state !== "Draft";
}

export function computeRemainingUsage(
  usedCount: number,
  usageLimit?: number | null
): number | null {
  if (usageLimit == null) {
    return null;
  }

  return Math.max(0, usageLimit - usedCount);
}

export function formatCustomerName(
  customer: PromotionUsageCustomerInput | null | undefined
): string | null {
  if (!customer) {
    return null;
  }

  const parts = [customer.firstName, customer.lastName]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part.length > 0);

  if (parts.length > 0) {
    return parts.join(" ");
  }

  const email = customer.emailAddress?.trim() ?? "";
  return email.length > 0 ? email : null;
}

export function summarizePromotionUsage(
  orders: ReadonlyArray<PromotionUsageOrderInput>,
  usageLimit: number | null | undefined
): PromotionUsageSummary {
  const mappedOrders: PromotionUsageOrderRecord[] = orders.map((order) => ({
    id: String(order.id),
    code: order.code,
    state: order.state,
    orderPlacedAt: order.orderPlacedAt ?? null,
    createdAt: order.createdAt,
    customerName: formatCustomerName(order.customer),
    currencyCode: order.currencyCode,
    totalWithTax: order.totalWithTax,
    countsTowardLimit: doesOrderCountTowardPromotionLimit(order.state),
  }));

  const usedCount = mappedOrders.filter((order) => order.countsTowardLimit).length;
  const normalizedLimit = usageLimit ?? null;

  return {
    usedCount,
    usageLimit: normalizedLimit,
    remainingCount: computeRemainingUsage(usedCount, normalizedLimit),
    orders: mappedOrders,
  };
}
