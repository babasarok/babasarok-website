import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";

export interface OrderChannel {
  id: string;
  code: string;
}

/**
 * The storefront channel an order was placed or drafted in: Vendure also
 * assigns every order to the default channel, so the other channel wins.
 */
export function orderStorefrontChannel<T extends { code: string }>(
  channels: readonly T[]
): T | undefined {
  return (
    channels.find((channel) => channel.code !== DEFAULT_CHANNEL_CODE) ??
    channels.find((channel) => channel.code === DEFAULT_CHANNEL_CODE)
  );
}

/**
 * Refuses pricing an order outside its storefront channel: Vendure reprices
 * with the active channel's promotions, prices and tax (ADR 0022 decision 14).
 */
export function orderPricingChannelRefusal(
  orderChannel: OrderChannel,
  activeChannelId: string
): string | undefined {
  if (orderChannel.id === activeChannelId) {
    return undefined;
  }

  const target =
    orderChannel.code === DEFAULT_CHANNEL_CODE
      ? "az alapértelmezett csatornára"
      : `a(z) „${orderChannel.code}” csatornára`;

  return (
    "A rendelést a saját csatornája árazza: ebben a csatornában más kedvezmények, árak és adók érvényesek. " +
    `Válts a dashboardban ${target}, és ott módosítsd a rendelést.`
  );
}
