import type { ShippingQuote } from "./schemas";

type Translate = (key: string, vars?: Record<string, unknown>) => string;

export interface DeliveryEstimate {
  min: number;
  max: number;
}

export function deliveryEstimate(method?: ShippingQuote): DeliveryEstimate | undefined {
  const min = method?.customFields?.estimatedDeliveryDaysMin ?? null;
  const max = method?.customFields?.estimatedDeliveryDaysMax ?? null;

  if (min === null && max === null) {
    return undefined;
  }

  const low = min ?? max;
  const high = max ?? min;

  if (low === null || high === null || low <= 0 || high <= 0) {
    return undefined;
  }

  return low <= high ? { min: low, max: high } : { min: high, max: low };
}

export function deliveryTimeLabel(estimate: DeliveryEstimate, translate: Translate): string {
  if (estimate.min === estimate.max) {
    if (estimate.min === 1) {
      return translate("deliveryTime.day");
    }

    return translate("deliveryTime.days", { n: estimate.min, count: estimate.min });
  }

  return translate("deliveryTime.range", {
    min: estimate.min,
    max: estimate.max,
    count: estimate.max,
  });
}
