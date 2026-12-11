import type { Order, RequestContext, TransactionalConnection } from "@vendure/core";
import { IsNull } from "typeorm";
import { IssuedDocument } from "../invoicing/issued-document.entity";
import { loadOrderStorefrontChannel } from "../storefront/order-storefront-channel";
import { awaitTransferInstructions } from "./await-transfer-instructions";
import { bankAccountOf } from "./bank-account";
import { transferInstructions, type TransferInstructions } from "./transfer-instructions";

/**
 * The transfer instructions for a placed order (needs its payments and
 * shipping methods loaded): its storefront channel's account, the deadline counted
 * from the order's díjbekérő once issued.
 */
export async function loadTransferInstructions(
  connection: TransactionalConnection,
  ctx: RequestContext,
  order: Order,
  now: Date
): Promise<TransferInstructions | null> {
  const channel = await loadOrderStorefrontChannel(connection, ctx, order.id);
  const dijbekero = await connection.getRepository(ctx, IssuedDocument).findOne({
    where: { orderCode: order.code, kind: "dijbekero", withdrawnAt: IsNull() },
    order: { issuedAt: "DESC" },
  });

  return transferInstructions(
    order,
    bankAccountOf(channel),
    dijbekero?.issuedAt ?? now,
    dijbekero?.documentNumber ?? null
  );
}

/**
 * The transfer instructions an email sends: with the díjbekérő's number once
 * issued, without it when the díjbekérő has not issued within the wait.
 */
export async function loadEmailTransferInstructions(
  connection: TransactionalConnection,
  ctx: RequestContext,
  order: Order
): Promise<TransferInstructions | null> {
  const now = new Date();

  return awaitTransferInstructions(() => loadTransferInstructions(connection, ctx, order, now));
}
