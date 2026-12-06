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

export type StorefrontSyncPlan =
  | { kind: "write-hu-price"; price: number }
  | { kind: "write-eur-price"; channelCode: string; price: number }
  | { kind: "skip" };

/**
 * What a sync would change. The HU storefront is every product's home: its
 * price row is always written. A named storefront's membership is the owner's
 * card act (ADR 0022 decision 9, revised) — the sync's only remaining duty
 * there is the price write, and only for a definition whose storefront pricing
 * is complete; anything else is skipped, never assigned and never removed.
 */
export function storefrontSyncPlan(
  definition: StoredProductDefinition,
  storefront: StorefrontCode,
  channelExists: boolean
): StorefrontSyncPlan {
  if (storefront === "hu") {
    const huDefinition = definitionForStorefront(definition, "hu");

    return { kind: "write-hu-price", price: huDefinition.basePrice };
  }

  if (!channelExists) {
    return { kind: "skip" };
  }

  const eurDefinition = definitionForStorefront(definition, "eur");

  if (eurDefinition === null) {
    return { kind: "skip" };
  }

  return {
    kind: "write-eur-price",
    channelCode: STOREFRONTS.eur.channel.code,
    price: eurDefinition.basePrice,
  };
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
