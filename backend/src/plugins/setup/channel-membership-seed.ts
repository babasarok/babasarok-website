import { PaymentMethod, StockLocation } from "@vendure/core";
import type { ChannelService, RequestContext, TransactionalConnection } from "@vendure/core";
import type { ID } from "@vendure/common/lib/shared-types";

/** Assigns the payment method with `code` to the channel, if both exist and it isn't yet. */
export async function assignPaymentMethod(
  ctx: RequestContext,
  connection: TransactionalConnection,
  channelService: ChannelService,
  code: string,
  channelId: ID
): Promise<void> {
  const paymentMethod = await connection.getRepository(ctx, PaymentMethod).findOne({
    where: { code },
    relations: { channels: true },
  });

  if (paymentMethod === null) {
    return;
  }

  if (paymentMethod.channels.some((channel) => channel.id === channelId)) {
    return;
  }

  await channelService.assignToChannels(ctx, PaymentMethod, paymentMethod.id, [channelId]);
}

/**
 * ADR 0022 decision 7: a variant's stock is shared across storefronts. Vendure
 * 3.8's default MultiChannelStockLocationStrategy counts a StockLevel only in
 * channels holding its StockLocation, so a storefront channel without the
 * default channel's locations would sell every stock-tracked variant at
 * saleable stock 0 — the ready-made products could never be bought there.
 */
export async function shareDefaultStockLocations(
  ctx: RequestContext,
  connection: TransactionalConnection,
  channelService: ChannelService,
  defaultChannelId: ID,
  storefrontChannelId: ID
): Promise<void> {
  const locations = await connection.getRepository(ctx, StockLocation).find({
    relations: { channels: true },
  });

  for (const location of locations) {
    const inDefault = location.channels.some((channel) => channel.id === defaultChannelId);

    if (!inDefault || location.channels.some((channel) => channel.id === storefrontChannelId)) {
      continue;
    }

    await channelService.assignToChannels(ctx, StockLocation, location.id, [storefrontChannelId]);
  }
}
