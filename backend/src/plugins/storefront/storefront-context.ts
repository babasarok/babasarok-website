import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import type { RequestContext } from "@vendure/core";
import {
  definitionForStorefront,
  type StorefrontProductDefinition,
  type StoredProductDefinition,
} from "../../shared/product-definition/storefront";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";

export function storefrontForRequestContext(ctx: RequestContext): StorefrontCode | null {
  if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
    return "hu";
  }

  if (ctx.channel.code === STOREFRONTS.eur.channel.code) {
    return "eur";
  }

  return null;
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
