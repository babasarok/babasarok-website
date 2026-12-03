import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  Payment,
  TransactionalConnection,
  UserInputError,
  internal_getRequestContext,
} from "@vendure/core";
import type { RefundOrderInput } from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import { DEPOSIT_REFUND_BLOCKED_MESSAGE, depositRefundRefused } from "./refund-policy";

/** The admin mutation the policy gate wraps (ADR 0021 §7). */
const GUARDED_MUTATIONS = new Set(["refundOrder"]);

/**
 * The refund-policy gate (ADR 0021 §7): the owner's `refundOrder` call is
 * refused when the target Payment carries the deposit role and fulfillment
 * has already started — the COD deposit's money and its előlegszámla both
 * stay. Everything else (unsettled payments, spent refund capacity, the
 * order's state) is Vendure's own validation and is not duplicated here.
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

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const paymentId = gqlContext.getArgs<{ input: RefundOrderInput }>().input.paymentId;
    const payment = await this.connection.getRepository(ctx, Payment).findOne({
      where: { id: paymentId },
      relations: { order: true },
    });

    if (
      payment !== null &&
      depositRefundRefused(payment, payment.order.customFields.fulfillmentStartedAt)
    ) {
      throw new UserInputError(DEPOSIT_REFUND_BLOCKED_MESSAGE);
    }

    return next.handle();
  }
}
