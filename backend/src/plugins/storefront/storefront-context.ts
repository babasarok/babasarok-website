import type { RequestContext } from "@vendure/core";
import {
  definitionForStorefront,
  type StorefrontProductDefinition,
  type StoredProductDefinition,
} from "../../shared/product-definition/storefront";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";

function storefrontForChannelCode(code: string): StorefrontCode | null {
  if (code === STOREFRONTS.hu.channel.code) {
    return "hu";
  }

  if (code === STOREFRONTS.eur.channel.code) {
    return "eur";
  }

  return null;
}

export function storefrontForRequestContext(ctx: RequestContext): StorefrontCode | null {
  return storefrontForChannelCode(ctx.channel.code);
}

export function definitionForChannel(
  stored: StoredProductDefinition,
  channel: { code: string }
): StorefrontProductDefinition {
  const storefront = storefrontForChannelCode(channel.code);

  if (storefront === null) {
    return null;
  }

  return definitionForStorefront(stored, storefront);
}

export function definitionForRequestContext(
  stored: StoredProductDefinition,
  ctx: RequestContext
): StorefrontProductDefinition {
  return definitionForChannel(stored, ctx.channel);
}
