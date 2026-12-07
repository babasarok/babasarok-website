import type { ApiType } from "@vendure/core";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";

const STOREFRONT_CHANNEL_CODES = Object.values(STOREFRONTS).map(
  (storefront) => storefront.channel.code
);

const DEFAULT_CHANNEL_WRITES = new Set([
  "createAssets",
  "createCollection",
  "createDraftOrder",
  "createFacet",
  "createFacetValues",
  "createPaymentMethod",
  "createProductOption",
  "createProductOptionGroup",
  "createPromotion",
  "createShippingMethod",
  "createStockLocation",
  "duplicateEntity",
  "updateProductVariant",
  "updateProductVariants",
]);

export interface ChannelRequest {
  apiType: ApiType;
  operation: string;
  fieldName: string;
  storefront: StorefrontCode | null;
}

/**
 * The default channel is the admin superset no storefront sells from (ADR
 * 0025): the shop API refuses it, and the admin API refuses creating there
 * what would reach no storefront, and writing variant prices no storefront
 * reads.
 */
export function defaultChannelRefusal(request: ChannelRequest): string | undefined {
  if (request.storefront !== null) {
    return undefined;
  }

  if (request.apiType === "shop") {
    return (
      "This request names no storefront channel: send the vendure-token header of a storefront " +
      `channel (${STOREFRONT_CHANNEL_CODES.join(", ")}).`
    );
  }

  if (request.operation !== "Mutation" || !DEFAULT_CHANNEL_WRITES.has(request.fieldName)) {
    return undefined;
  }

  return (
    "Az alapértelmezett csatorna az áruházak közös nézete: ami itt jön létre vagy itt kap árat, egyik áruházba sem kerül. " +
    `Válts a dashboardban a(z) ${STOREFRONT_CHANNEL_CODES.map((code) => `„${code}”`).join(" vagy ")} csatornára, és ott hozd létre.`
  );
}
