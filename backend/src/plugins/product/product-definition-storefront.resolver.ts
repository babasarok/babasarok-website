import { Allow, Ctx, Permission, RequestContext } from "@vendure/core";
import { Args, Mutation, Resolver } from "@nestjs/graphql";
import type { StorefrontMembershipGraph } from "./ready-made-storefront.service";
import { ProductDefinitionService } from "./product-definition.service";

/** The configurator products' storefront membership on the admin API: the
 * data the product page's Áruházak card renders for generated products, and
 * the owner's two acts on it — assigning a fully priced definition to the
 * storefront and removing it (ADR 0022 decision 9, revised). */
@Resolver()
export class ProductDefinitionStorefrontResolver {
  constructor(private productDefinitionService: ProductDefinitionService) {}

  @Mutation()
  @Allow(Permission.UpdateCatalog)
  async assignConfiguratorToStorefront(
    @Ctx() ctx: RequestContext,
    @Args("input") input: unknown
  ): Promise<StorefrontMembershipGraph> {
    return this.productDefinitionService.assignConfiguratorToStorefront(ctx, input);
  }

  @Mutation()
  @Allow(Permission.UpdateCatalog)
  async removeConfiguratorFromStorefront(
    @Ctx() ctx: RequestContext,
    @Args("input") input: unknown
  ): Promise<StorefrontMembershipGraph> {
    return this.productDefinitionService.removeConfiguratorFromStorefront(ctx, input);
  }
}

export const productDefinitionStorefrontSdl = `
  input ConfiguratorStorefrontInput {
    productId: ID!
    storefrontCode: String!
  }

  extend type Mutation {
    assignConfiguratorToStorefront(input: ConfiguratorStorefrontInput!): StorefrontMembership!
    removeConfiguratorFromStorefront(input: ConfiguratorStorefrontInput!): StorefrontMembership!
  }
`;
