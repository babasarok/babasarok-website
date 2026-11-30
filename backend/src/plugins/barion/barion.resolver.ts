import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import { Ctx, Order, OrderService, Relations, type RequestContext } from "@vendure/core";
import type { EntityRelationPaths } from "@vendure/core";
import gql from "graphql-tag";
import type { BarionStatus } from "./barion-payment-items";
import { BarionService } from "./barion.service";

export const barionShopSchema = gql`
  type BarionPaymentIntent {
    paymentId: String!
    gatewayUrl: String!
  }

  type BarionPaymentStatus {
    paymentId: String
    status: String!
  }

  extend type Mutation {
    "Starts a Barion Immediate payment for the placed order's payable, addressed by its code. The token is the emailed payment link's."
    createBarionPaymentIntent(orderCode: String!, token: String): BarionPaymentIntent!

    "Closes the pending order's Barion track: the buyer pays the placed order by bank transfer instead."
    switchPendingOrderToBankTransfer(orderCode: String!, token: String): String!
  }

  extend type Query {
    "The order's Barion payment status, for the session that started it, its buyer or the emailed link's holder."
    barionPaymentStatus(orderCode: String!, token: String): BarionPaymentStatus

    "The caller's unpaid Barion order, for the basket's fallback rendering."
    barionPendingOrder: Order
  }
`;

@Resolver()
export class BarionResolver {
  constructor(
    private readonly barionService: BarionService,
    private readonly orderService: OrderService
  ) {}

  @Mutation()
  async createBarionPaymentIntent(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("token") token: string | null
  ): Promise<{ paymentId: string; gatewayUrl: string }> {
    // Failures travel as coded refusals in the error message (the site owns the wording).
    return this.barionService.createPaymentIntent(ctx, orderCode, token);
  }

  @Mutation()
  async switchPendingOrderToBankTransfer(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("token") token: string | null
  ): Promise<string> {
    const id = await this.barionService.switchPendingOrderToBankTransfer(ctx, orderCode, token);
    const order = await this.orderService.findOne(ctx, id);

    return order?.code ?? orderCode;
  }

  @Query()
  async barionPendingOrder(
    @Ctx() ctx: RequestContext,
    @Relations({ entity: Order, omit: ["aggregateOrder", "sellerOrders"] })
    relations: EntityRelationPaths<Order>[]
  ): Promise<Order | null> {
    const id = await this.barionService.pendingOrderId(ctx);

    if (id === null) {
      return null;
    }

    return (await this.orderService.findOne(ctx, id, relations)) ?? null;
  }

  @Query()
  async barionPaymentStatus(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("token") token: string | null
  ): Promise<{ paymentId: string | null; status: BarionStatus }> {
    return this.barionService.paymentStatus(ctx, orderCode, token);
  }
}
