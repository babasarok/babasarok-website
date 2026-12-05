import { hasAnyStorefrontPrice } from "./stored";
import type { StorefrontCode } from "../storefront";
import type { StorefrontMoney } from "./model";
import type { ProductDefinition, ProductField } from "./product";
import type { StoredProductDefinition, StoredProductField } from "./stored";

export type { StorefrontCode } from "../storefront";
export type { StoredProductDefinition } from "./stored";

/** Null means the definition has no complete price for this storefront. */
export type StorefrontProductDefinition = ProductDefinition | null;

function projectedPrice(price: StorefrontMoney, storefront: StorefrontCode): number | undefined {
  return price[storefront];
}

function projectField(field: StoredProductField, storefront: StorefrontCode): ProductField | null {
  if (field.kind === "choice") {
    const options: Extract<ProductField, { kind: "choice" }>["options"] = [];

    for (const option of field.options) {
      const price = projectedPrice(option.price, storefront);

      if (price === undefined) {
        return null;
      }

      options.push({ ...option, price });
    }

    return { ...field, options };
  }

  if (field.kind === "input" || field.kind === "toggle") {
    const price = projectedPrice(field.price, storefront);

    if (price === undefined) {
      return null;
    }

    return { ...field, price };
  }

  if (field.kind === "material") {
    const options: Extract<ProductField, { kind: "material" }>["options"] = [];

    for (const option of field.options) {
      const price = projectedPrice(option.price, storefront);

      if (price === undefined) {
        return null;
      }

      options.push({ ...option, price });
    }

    return { ...field, options };
  }

  if (field.pricing.kind === "flat") {
    const price = projectedPrice(field.pricing.price, storefront);

    if (price === undefined) {
      return null;
    }

    return { ...field, pricing: { kind: "flat", price } };
  }

  const pricePerWord = projectedPrice(field.pricing.pricePerWord, storefront);

  if (pricePerWord === undefined) {
    return null;
  }

  return { ...field, pricing: { kind: "per-word", pricePerWord } };
}

export function definitionForStorefront<S extends StorefrontCode>(
  stored: StoredProductDefinition,
  storefront: S
): S extends "hu" ? ProductDefinition : ProductDefinition | null;
export function definitionForStorefront(
  stored: StoredProductDefinition,
  storefront: StorefrontCode
): StorefrontProductDefinition {
  const basePrice = projectedPrice(stored.basePrice, storefront);

  if (basePrice === undefined) {
    return null;
  }

  const fields: ProductDefinition["fields"] = [];

  for (const field of stored.fields) {
    const projected = projectField(field, storefront);

    if (projected === null) {
      return null;
    }

    fields.push(projected);
  }

  return { ...stored, basePrice, fields };
}

/**
 * The ADR 0023 decision 3 warning state ("EUR prices missing"): some amounts
 * carry the storefront while the definition is not fully priced for it — the
 * product is not sold there, and the dashboard warns. A definition with no
 * storefront amounts at all is simply not offered there and stays silent.
 */
export function hasMissingStorefrontPrices(
  stored: StoredProductDefinition,
  storefront: "eur"
): boolean {
  return (
    hasAnyStorefrontPrice(stored, storefront) &&
    definitionForStorefront(stored, storefront) === null
  );
}
