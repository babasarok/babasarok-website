import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import type { RequestContext } from "@vendure/core";
import {
  definitionForStorefront,
  type StorefrontCode,
  type StorefrontProductDefinition,
  type StoredProductDefinition,
} from "../../shared/product-definition/storefront";

export function storefrontForRequestContext(ctx: RequestContext): StorefrontCode | null {
  if (ctx.channel.code !== DEFAULT_CHANNEL_CODE) {
    return null;
  }

  return "hu";
}

export function definitionForRequestContext(
  stored: StoredProductDefinition,
  ctx: RequestContext
): StorefrontProductDefinition {
  const storefront = storefrontForRequestContext(ctx);

  if (storefront === null) {
    return null;
  }

  return definitionForStorefront(stored, storefront);
}
