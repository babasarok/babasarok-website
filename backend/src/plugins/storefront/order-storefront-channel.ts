import type { ID } from "@vendure/common/lib/shared-types";
import {
  Order,
  type Channel,
  type RequestContext,
  type TransactionalConnection,
} from "@vendure/core";
import { orderStorefrontChannel } from "./order-channel";

/**
 * The channel whose settings (VAT mode, tax zone, bank account, production
 * days) apply to an order, whatever channel the caller's context is in.
 */
export async function loadOrderStorefrontChannel(
  connection: TransactionalConnection,
  ctx: RequestContext,
  orderId: ID
): Promise<Channel> {
  const order = await connection.getRepository(ctx, Order).findOne({
    where: { id: orderId },
    relations: { channels: { defaultTaxZone: true, defaultShippingZone: true } },
  });

  if (order === null) {
    throw new Error(`Order ${String(orderId)} does not exist.`);
  }

  const channel = orderStorefrontChannel(order.channels);

  if (channel === undefined) {
    throw new Error(`Order ${String(orderId)} belongs to no channel.`);
  }

  return channel;
}

/** The caller's context re-scoped to the order's storefront channel. */
export async function orderStorefrontContext(
  connection: TransactionalConnection,
  ctx: RequestContext,
  orderId: ID
): Promise<RequestContext> {
  return ctx.copy(await loadOrderStorefrontChannel(connection, ctx, orderId));
}
