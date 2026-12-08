import { canonicalJson } from "../../shared/product-definition/index";
import {
  definitionForStorefront,
  type LocalizedText,
  type ProductDefinition,
  type StoredProductDefinition,
} from "../../shared/product-definition/index";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";
import { formatMoney } from "../../shared/currency";

/** The one native variant a generated product carries (ADR 0016). */
export interface VariantState {
  sku: string;
  name: LocalizedText;
  price: number;
}

export interface VariantDrift {
  kind: "presence" | "sku" | "rename" | "price";
  label: string;
  /** The changed values, display-ready; null for the presence kinds. */
  from: string | null;
  to: string | null;
}

export type StorefrontSyncPlan = { kind: "write-price"; price: number } | { kind: "skip" };

/**
 * The price a sync writes in a storefront the product is assigned to.
 * Membership is the owner's card act (ADR 0025) — the sync's storefront duty
 * is the price write, and only for a definition whose pricing in that
 * storefront is complete; anything else is skipped, never assigned and never
 * removed.
 */
export function storefrontSyncPlan(
  definition: StoredProductDefinition,
  storefront: StorefrontCode
): StorefrontSyncPlan {
  const storefrontDefinition = definitionForStorefront(definition, storefront);

  if (storefrontDefinition === null) {
    return { kind: "skip" };
  }

  return { kind: "write-price", price: storefrontDefinition.basePrice };
}

/**
 * The variant a sync of `definition` writes: the definition id as its SKU,
 * the native product's name in every language, and the base price. The
 * variant's price is display data only — orders price from the definition
 * and the line's selections.
 */
export function plannedVariant(
  definition: ProductDefinition,
  productName: LocalizedText
): VariantState {
  return { sku: definition.id, name: productName, price: definition.basePrice };
}

function textValue(text: LocalizedText): string {
  const languages = Object.keys(text);

  return languages.length === 1
    ? text[languages[0] as keyof LocalizedText]
    : languages
        .map((language) => `${language}: ${text[language as keyof LocalizedText]}`)
        .join(" / ");
}

/** What a sync would change on the native variants: empty when they match the plan. */
export function variantDrift(
  planned: VariantState,
  current: readonly VariantState[],
  currencyCode: string
): VariantDrift[] {
  const variant = current.at(0);

  if (variant === undefined) {
    return [{ kind: "presence", label: "A termék változata hiányzik", from: null, to: null }];
  }

  if (current.length > 1) {
    return [
      {
        kind: "presence",
        label: `${current.length} változat van egy helyett`,
        from: null,
        to: null,
      },
    ];
  }

  const drift: VariantDrift[] = [];

  if (variant.sku !== planned.sku) {
    drift.push({
      kind: "sku",
      label: `SKU eltér: ${variant.sku} → ${planned.sku}`,
      from: variant.sku,
      to: planned.sku,
    });
  }

  if (canonicalJson(variant.name) !== canonicalJson(planned.name)) {
    drift.push({
      kind: "rename",
      label: `Név eltér: ${variant.name.hu} → ${planned.name.hu}`,
      from: textValue(variant.name),
      to: textValue(planned.name),
    });
  }

  if (variant.price !== planned.price) {
    drift.push({
      kind: "price",
      label: `Ár eltér: ${variant.price} → ${planned.price}`,
      from: formatMoney(variant.price, currencyCode, "hu-HU"),
      to: formatMoney(planned.price, currencyCode, "hu-HU"),
    });
  }

  return drift;
}

/** A storefront's price row on the generated variant: one exists exactly while
 * the variant is in that storefront. */
export interface StorefrontPriceRow {
  storefront: StorefrontCode;
  currencyCode: string;
  price: number;
}

/** The storefront price rows a sync would rewrite: each differs from the
 * definition's price in that storefront. */
export function storefrontPriceDrift(
  definition: StoredProductDefinition,
  rows: readonly StorefrontPriceRow[]
): VariantDrift[] {
  return rows.flatMap((row) => {
    const plan = storefrontSyncPlan(definition, row.storefront);

    if (plan.kind === "skip" || plan.price === row.price) {
      return [];
    }

    const name = STOREFRONTS[row.storefront].name;

    return [
      {
        kind: "price",
        label: `${name} ár eltér: ${row.price} → ${plan.price}`,
        from: formatMoney(row.price, row.currencyCode, "hu-HU"),
        to: formatMoney(plan.price, row.currencyCode, "hu-HU"),
      },
    ];
  });
}
