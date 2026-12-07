import { ResolveField, Resolver } from "@nestjs/graphql";
import { Allow, Ctx, Permission, ProductVariant, RequestContext } from "@vendure/core";
import gql from "graphql-tag";
import { storefrontForRequestContext } from "./storefront-context";

export const storefrontChannelActiveSdl = gql`
  extend type ProductVariant {
    """
    Whether the request's channel is a storefront's: only there are the
    variant's prices read by a shop (ADR 0025).
    """
    storefrontChannelActive: Boolean!
  }
`;

/** Lets the dashboard's variant page decide synchronously whether its price
 * fields reach a shop. */
@Resolver(() => ProductVariant)
export class StorefrontChannelActiveResolver {
  @ResolveField(() => Boolean, { name: "storefrontChannelActive" })
  @Allow(Permission.ReadCatalog)
  storefrontChannelActive(@Ctx() ctx: RequestContext): boolean {
    return storefrontForRequestContext(ctx) !== null;
  }
}
