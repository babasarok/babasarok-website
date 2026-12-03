import type { ProductDefinition } from "./product";
import type { StorefrontCode } from "../storefront";

export type { StorefrontCode } from "../storefront";

export type StoredProductDefinition = ProductDefinition;

/** Null means the definition has no complete price for this storefront. */
export type StorefrontProductDefinition = ProductDefinition | null;

export function definitionForStorefront(
  stored: StoredProductDefinition,
  storefront: StorefrontCode
): StorefrontProductDefinition {
  const projectors: Record<
    StorefrontCode,
    (definition: StoredProductDefinition) => StorefrontProductDefinition
  > = {
    hu: (definition) => definition,
    eur: () => null,
  };

  return projectors[storefront](stored);
}
