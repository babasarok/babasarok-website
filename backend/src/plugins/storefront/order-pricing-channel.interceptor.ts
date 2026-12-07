import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  internal_getRequestContext,
  Order,
  TransactionalConnection,
  UserInputError,
} from "@vendure/core";
import type { MutationModifyOrderArgs } from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import { orderPricingChannelRefusal, orderStorefrontChannel } from "./order-channel";

const DRAFT_ORDER_MUTATIONS = new Set([
  "addItemToDraftOrder",
  "adjustDraftOrderLine",
  "removeDraftOrderLine",
  "setDraftOrderCustomFields",
  "setCustomerForDraftOrder",
  "setDraftOrderShippingAddress",
  "setDraftOrderBillingAddress",
  "unsetDraftOrderShippingAddress",
  "unsetDraftOrderBillingAddress",
  "applyCouponCodeToDraftOrder",
  "removeCouponCodeFromDraftOrder",
  "setDraftOrderShippingMethod",
]);

@Injectable()
export class OrderPricingChannelInterceptor implements NestInterceptor {
  constructor(private connection: TransactionalConnection) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info?.parentType.name !== "Mutation") {
      return next.handle();
    }

    const orderId = this.pricedOrderId(gqlContext, info.fieldName);

    if (orderId === undefined) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { id: orderId },
      relations: { channels: true },
    });

    if (order === null) {
      return next.handle();
    }

    const orderChannel = orderStorefrontChannel(
      order.channels.map((channel) => ({ id: String(channel.id), code: channel.code }))
    );

    if (orderChannel === undefined) {
      return next.handle();
    }

    const refusal = orderPricingChannelRefusal(orderChannel, String(ctx.channelId));

    if (refusal !== undefined) {
      throw new UserInputError(refusal);
    }

    return next.handle();
  }

  private pricedOrderId(gqlContext: GqlExecutionContext, fieldName: string): string | undefined {
    if (fieldName === "modifyOrder") {
      return String(gqlContext.getArgs<MutationModifyOrderArgs>().input.orderId);
    }

    if (DRAFT_ORDER_MUTATIONS.has(fieldName)) {
      return String(gqlContext.getArgs<{ orderId: string | number }>().orderId);
    }

    return undefined;
  }
}
