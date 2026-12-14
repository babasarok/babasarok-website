import gql from "graphql-tag";
import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { ShopCatalogPromotionResolver } from "./catalog-promotion.resolver";

const shopCatalogPromotionSchema = gql`
  enum CatalogPromotionKind {
    percentage
  }

  type CatalogPromotion {
    id: ID!
    name: String!
    kind: CatalogPromotionKind!
    value: Float!
    variantIds: [ID!]!
    facetValueIds: [ID!]!
  }

  extend type Query {
    catalogPromotions: [CatalogPromotion!]!
  }
`;

@VendurePlugin({
  imports: [PluginCommonModule],
  shopApiExtensions: {
    schema: shopCatalogPromotionSchema,
    resolvers: [ShopCatalogPromotionResolver],
  },
})
export class CatalogPromotionPlugin {}
