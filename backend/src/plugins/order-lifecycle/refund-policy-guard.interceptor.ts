import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  Order,
  Payment,
  TransactionalConnection,
  UserInputError,
  internal_getRequestContext,
  type ID,
  type RequestContext,
} from "@vendure/core";
import type { ModifyOrderInput, RefundOrderInput } from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { In } from "typeorm";
import { isRestContext } from "../../shared/rest-guard";
import { IssuedDocument } from "../invoicing/issued-document.entity";
import { DEPOSIT_REFUND_BLOCKED_MESSAGE, depositRefundRefused } from "./refund-policy";

/** The admin mutations the policy gate wraps (ADR 0021 §7). */
const GUARDED_MUTATIONS = new Set(["refundOrder", "modifyOrder"]);

const SETTLED_ORDER_STATES = new Set(["PaymentSettled", "Delivered"]);

/**
 * The refund-policy gate (ADR 0021 §7): the owner's `refundOrder` or
 * `modifyOrder` call is refused when a target Payment carries the deposit
 * role, fulfillment has already started, and the order has not settled in
 * full — the COD deposit's money and its előlegszámla both stay. Once the
 * order has settled in full, COD aligns with prepaid and the deposit leg may
 * be refunded too.
 */
@Injectable()
export class RefundPolicyGuardInterceptor implements NestInterceptor {
  constructor(private readonly connection: TransactionalConnection) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info?.parentType.name !== "Mutation" || !GUARDED_MUTATIONS.has(info.fieldName)) {
      return next.handle();
    }

    const paymentIds = refundTargetPaymentIds(info.fieldName, gqlContext);

    if (paymentIds.length === 0) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const payments = await this.connection.getRepository(ctx, Payment).find({
      where: { id: In(paymentIds) },
      relations: { order: { payments: true } },
    });

    for (const payment of payments) {
      if (!depositRefundRefused(payment, payment.order.customFields.fulfillmentStartedAt)) {
        continue;
      }

      if (await this.isOrderSettled(ctx, payment.order)) {
        continue;
      }

      throw new UserInputError(DEPOSIT_REFUND_BLOCKED_MESSAGE);
    }

    return next.handle();
  }

  private async isOrderSettled(ctx: RequestContext, order: Order): Promise<boolean> {
    if (SETTLED_ORDER_STATES.has(order.state)) {
      return true;
    }

    if (
      order.payments.some(
        (candidate) => candidate.state === "Settled" && candidate.metadata["role"] !== "deposit"
      )
    ) {
      return true;
    }

    const vegszamla = await this.connection.getRepository(ctx, IssuedDocument).findOne({
      where: { orderCode: order.code, kind: "vegszamla" },
    });

    return vegszamla !== null;
  }
}

function refundTargetPaymentIds(fieldName: string, gqlContext: GqlExecutionContext): ID[] {
  if (fieldName === "refundOrder") {
    return [gqlContext.getArgs<{ input: RefundOrderInput }>().input.paymentId];
  }

  const input = gqlContext.getArgs<{ input: ModifyOrderInput }>().input;
  const ids: ID[] = [];

  if (input.refund?.paymentId !== undefined) {
    ids.push(input.refund.paymentId);
  }

  for (const refund of input.refunds ?? []) {
    ids.push(refund.paymentId);
  }

  return ids;
}
