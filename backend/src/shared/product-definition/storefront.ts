import { hasAnyStorefrontPrice, lengthPricingSourceFieldId } from "./stored";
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

function projectField(
  field: StoredProductField,
  storefront: StorefrontCode,
  sourceFieldId: string | undefined
): ProductField | null {
  if (field.kind === "choice") {
    const scales = field.id === sourceFieldId;
    const options: Extract<ProductField, { kind: "choice" }>["options"] = [];

    for (const option of field.options) {
      const price = projectedPrice(option.price, storefront);

      if (price === undefined && !scales) {
        return null;
      }

      options.push({ ...option, price: price ?? 0 });
    }

    return { ...field, options };
  }

  if (field.kind === "input" || field.kind === "toggle") {
    const price = projectedPrice(field.price, storefront);

    if (price === undefined && field.id !== sourceFieldId) {
      return null;
    }

    return { ...field, price: price ?? 0 };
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
  const sourceFieldId = lengthPricingSourceFieldId(stored);

  for (const field of stored.fields) {
    const projected = projectField(field, storefront, sourceFieldId);

    if (projected === null) {
      return null;
    }

    fields.push(projected);
  }

  return { ...stored, basePrice, fields };
}

/** The EUR amounts a definition lacks. `fields` lists one entry per field
 * with anything missing; `optionIds` holds the choice option ids (material
 * options contribute their materialId), empty when the field's own price or
 * pricing rate is the missing one. Null means fully priced. */
export interface MissingStorefrontPrices {
  basePrice: boolean;
  fields: Array<{ fieldId: string; optionIds: string[] }>;
}

export function missingStorefrontPrices(
  stored: StoredProductDefinition,
  storefront: "eur"
): MissingStorefrontPrices | null {
  const missing: MissingStorefrontPrices = { basePrice: false, fields: [] };

  const push = (fieldId: string, optionIds: string[]): void => {
    if (optionIds.length > 0) {
      missing.fields.push({ fieldId, optionIds });
    }
  };

  if (stored.basePrice[storefront] === undefined) {
    missing.basePrice = true;
  }

  const sourceFieldId = lengthPricingSourceFieldId(stored);

  for (const field of stored.fields) {
    if (field.kind === "choice") {
      if (field.id !== sourceFieldId) {
        push(
          field.id,
          field.options
            .filter((option) => option.price[storefront] === undefined)
            .map((option) => option.id)
        );
      }

      continue;
    }

    if (field.kind === "material") {
      push(
        field.id,
        field.options
          .filter((option) => option.price[storefront] === undefined)
          .map((option) => option.materialId)
      );
      continue;
    }

    const price =
      field.kind === "input" || field.kind === "toggle"
        ? field.price
        : field.pricing.kind === "flat"
          ? field.pricing.price
          : field.pricing.pricePerWord;

    if (field.id !== sourceFieldId && price[storefront] === undefined) {
      missing.fields.push({ fieldId: field.id, optionIds: [] });
    }
  }

  if (!missing.basePrice && missing.fields.length === 0) {
    return null;
  }

  return missing;
}

/** The total number of amounts a MissingStorefrontPrices result carries: the
 * base price counts one, and so does each missing option or field-level
 * price. */
export function countMissingStorefrontPrices(missing: MissingStorefrontPrices): number {
  let count = missing.basePrice ? 1 : 0;

  for (const field of missing.fields) {
    if (field.optionIds.length > 0) {
      count += field.optionIds.length;
      continue;
    }

    count += 1;
  }

  return count;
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

/** The missing amounts as display-ready items, named by the field's hu label
 * (its id when the field is gone) and the missing options' ids. The refusal
 * messages and the dashboard's card reason render this same list. */
export function missingStorefrontPriceItems(
  stored: StoredProductDefinition,
  missing: MissingStorefrontPrices
): string[] {
  const items: string[] = [];

  if (missing.basePrice) {
    items.push("alapár");
  }

  for (const entry of missing.fields) {
    const field = stored.fields.find((candidate) => candidate.id === entry.fieldId);
    const label = field?.label.hu ?? entry.fieldId;

    items.push(entry.optionIds.length === 0 ? label : `${label} (${entry.optionIds.join(", ")})`);
  }

  return items;
}
