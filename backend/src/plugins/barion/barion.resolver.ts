import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import { Ctx, Order, OrderService, Relations, type RequestContext } from "@vendure/core";
import type { EntityRelationPaths } from "@vendure/core";
import type { PaymentMethodQuote } from "@vendure/common/lib/generated-shop-types";
import gql from "graphql-tag";
import type { BarionPaymentStatusResult } from "./barion.service";
import { BarionService } from "./barion.service";
import type { TransferInstructions } from "../bank-transfer/transfer-instructions";

export const barionShopSchema = gql`
  type BarionPaymentIntent {
    paymentId: String!
    gatewayUrl: String!
  }

  type BarionPaymentStatus {
    paymentId: String
    status: String!
    "The placed order's currency, once the caller may see the payment; null otherwise."
    currencyCode: String
    "Whether the buyer may pay the order by transfer: the order channel's assignment and the transfer pipeline's currency capability; null while the caller may not see the payment."
    bankTransfer: Boolean
  }

  "How to pay a placed order by bank transfer. The reference is the díjbekérő's number once issued, null before it exists; the deadline an ISO date."
  type BankTransferInstructions {
    beneficiary: String!
    accountNumber: String!
    iban: String
    swift: String
    amount: Money!
    currencyCode: CurrencyCode!
    reference: String
    deadline: String!
  }

  extend type Query {
    "The caller's pending order's payment methods, for the payment step's menu (ADR 0022 decision 10)."
    barionPendingPaymentMethods: [PaymentMethodQuote!]!
  }

  extend type Mutation {
    "Starts a Barion Immediate payment for the placed order's payable, addressed by its code. The token is the emailed payment link's."
    createBarionPaymentIntent(orderCode: String!, token: String): BarionPaymentIntent!

    "Closes the pending order's Barion track: the buyer pays the placed order by bank transfer instead."
    switchPendingOrderToBankTransfer(orderCode: String!, token: String): String!

    "Cancels the caller's unpaid pending Barion order so the buyer can start a fresh basket."
    cancelPendingBarionOrder(orderCode: String!): Boolean!
  }

  extend type Query {
    "The order's Barion payment status, for the session that started it, its buyer or the emailed link's holder."
    barionPaymentStatus(orderCode: String!, token: String): BarionPaymentStatus

    "How to pay the placed, unpaid order by transfer, for the session that placed it, its buyer or the emailed link's holder."
    bankTransferInstructions(orderCode: String!, token: String): BankTransferInstructions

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

  @Mutation()
  async cancelPendingBarionOrder(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string
  ): Promise<boolean> {
    return this.barionService.cancelPendingOrder(ctx, orderCode);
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
  async barionPendingPaymentMethods(@Ctx() ctx: RequestContext): Promise<PaymentMethodQuote[]> {
    return this.barionService.pendingOrderPaymentMethods(ctx);
  }

  @Query()
  async barionPaymentStatus(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("token") token: string | null
  ): Promise<BarionPaymentStatusResult> {
    return this.barionService.paymentStatus(ctx, orderCode, token);
  }

  @Query()
  async bankTransferInstructions(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("token") token: string | null
  ): Promise<TransferInstructions | null> {
    return this.barionService.transferInstructions(ctx, orderCode, token);
  }
}
