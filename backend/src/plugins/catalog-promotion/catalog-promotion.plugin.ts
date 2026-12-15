import gql from "graphql-tag";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { ShopCatalogPromotionResolver } from "./catalog-promotion.resolver";
import { PromotionGuardInterceptor } from "./promotion-guard.interceptor";

const shopCatalogPromotionSchema = gql`
  enum CatalogPromotionKind {
    percentage
    fixed
    freeShipping
    buyXGetY
  }

  enum CatalogPromotionScope {
    item
    order
    shipping
  }

  enum CatalogPromotionConditionKind {
    minimumOrderAmount
    containsProducts
    hasFacetValues
    buyXGetY
  }

  type CatalogPromotionCondition {
    kind: CatalogPromotionConditionKind!
    amount: Int
    taxInclusive: Boolean
    minimum: Int
    variantIds: [ID!]!
    facetValueIds: [ID!]!
    amountX: Int
    variantIdsX: [ID!]!
    amountY: Int
    variantIdsY: [ID!]!
  }

  type CatalogPromotion {
    id: ID!
    name: String!
    kind: CatalogPromotionKind!
    scope: CatalogPromotionScope!
    value: Float!
    variantIds: [ID!]!
    facetValueIds: [ID!]!
    conditions: [CatalogPromotionCondition!]!
  }

  extend type Query {
    catalogPromotions: [CatalogPromotion!]!
  }
`;

@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [{ provide: APP_INTERCEPTOR, useClass: PromotionGuardInterceptor }],
  shopApiExtensions: {
    schema: shopCatalogPromotionSchema,
    resolvers: [ShopCatalogPromotionResolver],
  },
})
export class CatalogPromotionPlugin {}
