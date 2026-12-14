import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import { Ctx, type RequestContext } from "@vendure/core";
import gql from "graphql-tag";
import type { CustomerOrderView } from "./customer-order-view";
import { CustomerOrdersService } from "./customer-orders.service";

export const customerOrdersShopSchema = gql`
  type CustomerOrder {
    code: String!
    state: String!
    currencyCode: String!
    createdAt: String!
    "The checkout's payment arrangement: full (prepay) or deposit (the rest at delivery)."
    paymentArrangement: String
    "What the customer still owes, 0 when covered."
    outstandingAmount: Int!
    "The amount the courier collects on a COD order; null otherwise."
    codRemainderAmount: Int
    totals: CustomerOrderTotals!
    lines: [CustomerOrderLine!]!
    payments: [CustomerOrderPayment!]!
    delivery: CustomerOrderDelivery
    billing: CustomerOrderAddress
    updates: [CustomerOrderUpdate!]!
    paymentOptions: [CustomerOrderPaymentOption!]!
  }

  type CustomerOrderTotals {
    subTotal: Int!
    shipping: Int!
    totalWithTax: Int!
    "The deposit the arrangement collects at placement; null on a full-prepay order."
    depositAmount: Int
  }

  type CustomerOrderLine {
    id: ID!
    productName: String!
    productSlug: String
    quantity: Int!
    unitPriceWithTax: Int!
    linePriceWithTax: Int!
    "The line's configuration as one human-readable summary; null without one."
    selections: String
  }

  type CustomerOrderPayment {
    id: ID!
    amount: Int!
    method: String!
    state: String!
    createdAt: String!
  }

  type CustomerOrderDelivery {
    method: String!
    "The parcel's public tracking page; null while there is nothing to track."
    trackingUrl: String
    address: CustomerOrderAddress
  }

  type CustomerOrderAddress {
    fullName: String!
    streetLine1: String!
    streetLine2: String
    city: String!
    postcode: String!
    "The ISO country code."
    country: String!
    phoneNumber: String
  }

  "One dated entry of the order's updates feed; the site's dictionaries word the messageCode per locale."
  type CustomerOrderUpdate {
    date: String!
    "state | payment | modification | shipping | note"
    kind: String!
    messageCode: String!
    "JSON-encoded arguments the wording needs (amounts, state names, the note text)."
    messageArgs: String
    trackingUrl: String
  }

  "A payment action the page may render; the amount is what the option settles."
  type CustomerOrderPaymentOption {
    method: String!
    amount: Int!
  }

  extend type Query {
    "The placed order's view for whoever the access model accepts (order-scoped cookie, accessToken, the placing session, the registered buyer); null otherwise, never an error."
    customerOrder(orderCode: String!, accessToken: String): CustomerOrder
  }

  extend type Mutation {
    "Exchanges a recovery link's token for the order-scoped session cookie and returns the view; null on an invalid token."
    exchangeCustomerOrderToken(orderCode: String!, accessToken: String!): CustomerOrder

    "Always true; emails the order page's capability link when the email and code match one placed order."
    requestCustomerOrderLink(email: String!, orderCode: String!): Boolean!
  }
`;

@Resolver()
export class CustomerOrdersResolver {
  constructor(private readonly customerOrdersService: CustomerOrdersService) {}

  @Query()
  async customerOrder(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("accessToken") accessToken: string | null
  ): Promise<CustomerOrderView | null> {
    return this.customerOrdersService.customerOrder(ctx, orderCode, accessToken);
  }

  @Mutation()
  async exchangeCustomerOrderToken(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string,
    @Args("accessToken") accessToken: string
  ): Promise<CustomerOrderView | null> {
    return this.customerOrdersService.exchangeCustomerOrderToken(ctx, orderCode, accessToken);
  }

  @Mutation()
  async requestCustomerOrderLink(
    @Ctx() ctx: RequestContext,
    @Args("email") email: string,
    @Args("orderCode") orderCode: string
  ): Promise<boolean> {
    return this.customerOrdersService.requestOrderLink(ctx, email, orderCode);
  }
}
