import { Allow, Ctx, Permission, RequestContext } from "@vendure/core";
import { Args, Mutation, Resolver } from "@nestjs/graphql";
import type { StorefrontMembershipGraph } from "./ready-made-storefront.service";
import { ProductDefinitionService } from "./product-definition.service";

/** Adding a configurator product to a storefront on the admin API, at the
 * definition's prices there (ADR 0022 decision 9, ADR 0025); removal is the
 * kind-agnostic removeProductFromStorefront. */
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
}

export const productDefinitionStorefrontSdl = `
  extend type Mutation {
    assignConfiguratorToStorefront(input: ProductStorefrontInput!): StorefrontMembership!
  }
`;
