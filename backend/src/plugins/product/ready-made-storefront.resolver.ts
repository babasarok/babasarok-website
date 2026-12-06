import { Allow, Ctx, Permission, RequestContext } from "@vendure/core";
import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import {
  ReadyMadeStorefrontService,
  type StorefrontMembershipGraph,
} from "./ready-made-storefront.service";

/** The ready-made storefront membership on the admin API: the data the
 * product page's "Add to <storefront>" card and dialog render, and the one
 * mutation the dialog's save drives (ADR 0023 decision 5, ready-made part). */
@Resolver()
export class ReadyMadeStorefrontResolver {
  constructor(private readyMadeStorefrontService: ReadyMadeStorefrontService) {}

  @Query()
  @Allow(Permission.ReadCatalog)
  async storefrontMemberships(
    @Ctx() ctx: RequestContext,
    @Args("productId") productId: string
  ): Promise<StorefrontMembershipGraph[]> {
    return this.readyMadeStorefrontService.memberships(ctx, Number(productId));
  }

  @Mutation()
  @Allow(Permission.UpdateCatalog)
  async addProductToStorefront(
    @Ctx() ctx: RequestContext,
    @Args("input") input: unknown
  ): Promise<StorefrontMembershipGraph> {
    return this.readyMadeStorefrontService.addToStorefront(ctx, input);
  }
}

export const readyMadeStorefrontSdl = `
  type StorefrontVariantMembership {
    variantId: ID!
    name: String!
    sku: String!
    assigned: Boolean!
    price: Int
  }

  type StorefrontMembership {
    storefrontCode: String!
    productAssigned: Boolean!
    variants: [StorefrontVariantMembership!]!
  }

  input StorefrontVariantPriceInput {
    variantId: ID!
    price: Int!
  }

  input AddProductToStorefrontInput {
    productId: ID!
    storefrontCode: String!
    prices: [StorefrontVariantPriceInput!]!
  }

  extend type Query {
    storefrontMemberships(productId: ID!): [StorefrontMembership!]!
  }

  extend type Mutation {
    addProductToStorefront(input: AddProductToStorefrontInput!): StorefrontMembership!
  }
`;
