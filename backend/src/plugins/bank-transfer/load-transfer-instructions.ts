import type { Order, RequestContext, TransactionalConnection } from "@vendure/core";
import { IsNull } from "typeorm";
import { IssuedDocument } from "../invoicing/issued-document.entity";
import { paymentsRecordedFrom } from "../invoicing/reconciliation";
import { loadOrderStorefrontChannel } from "../storefront/order-storefront-channel";
import { awaitTransferInstructions } from "./await-transfer-instructions";
import { bankAccountOf } from "./bank-account";
import { transferInstructions, type TransferInstructions } from "./transfer-instructions";

/** The newest open díjbekérő whose amount has not yet been covered by recorded payments. */
export async function findUnsatisfiedDijbekero(
  connection: TransactionalConnection,
  ctx: RequestContext,
  order: Order
): Promise<IssuedDocument | null> {
  const open = await connection.getRepository(ctx, IssuedDocument).find({
    where: { orderCode: order.code, kind: "dijbekero", withdrawnAt: IsNull() },
    order: { issuedAt: "DESC" },
  });

  return (
    open.find(
      (doc) =>
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- pg reads bigint columns back as strings
        paymentsRecordedFrom(order.payments, doc.documentNumber) < Number(doc.amount)
    ) ?? null
  );
}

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
  const dijbekero = await findUnsatisfiedDijbekero(connection, ctx, order);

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
