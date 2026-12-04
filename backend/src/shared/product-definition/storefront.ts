import type { ProductDefinition } from "./product";

export type StorefrontCode = "hu";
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
  };

  return projectors[storefront](stored);
}
