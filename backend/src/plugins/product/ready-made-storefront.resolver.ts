import { Allow, Ctx, Permission, RequestContext } from "@vendure/core";
import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import {
  ReadyMadeStorefrontService,
  type StorefrontMembershipGraph,
} from "./ready-made-storefront.service";

/** The storefront membership on the admin API: the data the product page's
 * storefront cards render, the removal both cards offer, and the mutations
 * the ready-made card's dialogs drive — "Add to <storefront>" and "Árak
 * módosítása" (ADR 0023 decision 5, ADR 0025). */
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

  @Mutation()
  @Allow(Permission.UpdateCatalog)
  async removeProductFromStorefront(
    @Ctx() ctx: RequestContext,
    @Args("input") input: unknown
  ): Promise<StorefrontMembershipGraph> {
    return this.readyMadeStorefrontService.removeFromStorefront(ctx, input);
  }

  @Mutation()
  @Allow(Permission.UpdateCatalog)
  async setStorefrontPrices(
    @Ctx() ctx: RequestContext,
    @Args("input") input: unknown
  ): Promise<StorefrontMembershipGraph> {
    return this.readyMadeStorefrontService.setStorefrontPrices(ctx, input);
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

  input ProductStorefrontInput {
    productId: ID!
    storefrontCode: String!
  }

  input SetStorefrontPricesInput {
    productId: ID!
    storefrontCode: String!
    prices: [StorefrontVariantPriceInput!]!
  }

  extend type Query {
    storefrontMemberships(productId: ID!): [StorefrontMembership!]!
  }

  extend type Mutation {
    addProductToStorefront(input: AddProductToStorefrontInput!): StorefrontMembership!
    removeProductFromStorefront(input: ProductStorefrontInput!): StorefrontMembership!
    setStorefrontPrices(input: SetStorefrontPricesInput!): StorefrontMembership!
  }
`;
