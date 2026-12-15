import { z } from "zod";
import { POSTA_METHOD_CODE } from "../../plugins/posta/posta-codes";
import { PRODUCT_SET_ACTION_CODE } from "../../plugins/product-set/set-codes";
import {
  orderPricingChannelRefusal,
  orderStorefrontChannel,
} from "../../plugins/storefront/order-channel";

const OrderStateSchema = z.object({ state: z.string() });

const PostaShippingSchema = z.object({
  state: z.string(),
  shippingLines: z
    .array(
      z.object({
        shippingMethod: z
          .object({
            code: z.string(),
          })
          .nullish(),
      })
    )
    .nullish(),
});

const OrderFulfillmentsSchema = z.object({
  fulfillments: z
    .array(
      z.object({
        method: z.string().nullish(),
        state: z.string().nullish(),
      })
    )
    .nullish(),
});

const OrderChannelsSchema = z.object({
  channels: z
    .array(
      z.object({
        id: z.string(),
        code: z.string(),
      })
    )
    .nullish(),
});

const OrderPaymentsSchema = z.object({
  payments: z
    .array(
      z.object({
        state: z.string().nullish(),
        method: z.string().nullish(),
      })
    )
    .nullish(),
});

export function hasPostaShippingMethod(entity: unknown): boolean {
  const parsed = PostaShippingSchema.safeParse(entity);

  if (!parsed.success || parsed.data.state === "Cancelled" || parsed.data.state === "Delivered") {
    return false;
  }

  return (parsed.data.shippingLines ?? []).some(
    (line) => line.shippingMethod?.code === POSTA_METHOD_CODE
  );
}

export function isUnpaidOrder(entity: unknown): boolean {
  const parsed = OrderStateSchema.safeParse(entity);

  return parsed.success && parsed.data.state === "ArrangingPayment";
}

export function isReturnedOrder(entity: unknown): boolean {
  const parsed = OrderStateSchema.safeParse(entity);

  return parsed.success && parsed.data.state === "Returned";
}

export function hasLiveGlsFulfillment(entity: unknown): boolean {
  const parsed = OrderFulfillmentsSchema.safeParse(entity);

  if (!parsed.success) {
    return false;
  }

  return (parsed.data.fulfillments ?? []).some(
    (fulfillment) =>
      fulfillment.method === "GLS" &&
      fulfillment.state !== "Cancelled" &&
      fulfillment.state !== "Delivered"
  );
}

export function wrongChannelMessage(entity: unknown, activeChannelId?: string): string | undefined {
  const parsed = OrderChannelsSchema.safeParse(entity);

  if (!parsed.success) {
    return undefined;
  }

  const orderChannel = orderStorefrontChannel(parsed.data.channels ?? []);

  if (orderChannel === undefined || activeChannelId === undefined) {
    return undefined;
  }

  return orderPricingChannelRefusal(orderChannel, activeChannelId);
}

export function hasSettledCodRemainder(entity: unknown): boolean {
  const parsed = OrderPaymentsSchema.safeParse(entity);

  if (!parsed.success) {
    return false;
  }

  return (parsed.data.payments ?? []).some(
    (payment) => payment.state === "Settled" && payment.method === "cod-remainder"
  );
}

export interface PromotionWithActions {
  id: string;
  actions: ReadonlyArray<{ code: string }>;
}

export interface DiscountedOrderLines {
  lines?:
    | ReadonlyArray<{
        discounts?:
          | ReadonlyArray<{
              adjustmentSource: string;
              amountWithTax: number;
              type: string;
            }>
          | null
          | undefined;
      }>
    | null
    | undefined;
}

export function hasProductSetDiscount(
  order: DiscountedOrderLines,
  promotions: readonly PromotionWithActions[]
): boolean {
  const setSources = new Set(
    promotions
      .filter((promotion) =>
        promotion.actions.some((action) => action.code === PRODUCT_SET_ACTION_CODE)
      )
      .map((promotion) => `PROMOTION:${promotion.id}`)
  );

  if (setSources.size === 0) {
    return false;
  }

  for (const line of order.lines ?? []) {
    for (const discount of line.discounts ?? []) {
      if (
        discount.type === "PROMOTION" &&
        discount.amountWithTax < 0 &&
        setSources.has(discount.adjustmentSource)
      ) {
        return true;
      }
    }
  }

  return false;
}
