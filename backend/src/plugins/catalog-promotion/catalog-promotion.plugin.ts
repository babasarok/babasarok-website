import gql from "graphql-tag";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { ShopCatalogPromotionResolver } from "./catalog-promotion.resolver";
import { PromotionGuardInterceptor } from "./promotion-guard.interceptor";
import {
  AdminPromotionFieldResolver,
  AdminPromotionUsageResolver,
} from "./promotion-usage.resolver";
import { PromotionUsageService } from "./promotion-usage.service";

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

const adminPromotionUsageSchema = gql`
  type PromotionUsageOrder {
    id: ID!
    code: String!
    state: String!
    orderPlacedAt: DateTime
    createdAt: DateTime!
    customerName: String
    currencyCode: String!
    totalWithTax: Int!
    countsTowardLimit: Boolean!
  }

  type PromotionUsage {
    usedCount: Int!
    usageLimit: Int
    remainingCount: Int
    orders: [PromotionUsageOrder!]!
  }

  extend type Promotion {
    usageCount: Int!
  }

  extend type Query {
    promotionUsage(promotionId: ID!): PromotionUsage
  }
`;

@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [
    PromotionUsageService,
    { provide: APP_INTERCEPTOR, useClass: PromotionGuardInterceptor },
  ],
  shopApiExtensions: {
    schema: shopCatalogPromotionSchema,
    resolvers: [ShopCatalogPromotionResolver],
  },
  adminApiExtensions: {
    schema: adminPromotionUsageSchema,
    resolvers: [AdminPromotionUsageResolver, AdminPromotionFieldResolver],
  },
  dashboard: "../../dashboard/catalog-promotion/promotion-usage.tsx",
})
export class CatalogPromotionPlugin {}
