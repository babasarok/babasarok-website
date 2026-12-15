import { formatMoney } from "@/lib/basket/money";
import type { Locale } from "@/lib/i18n";
import type { CatalogProduct, CatalogPromotion } from "./mappers";

export interface DiscountedPrice {
  originalPrice: number;
  discountedPrice: number;
  discountAmount: number;
  percentOff: number;
  labels: string[];
}

export interface SaleBadge {
  percentOff: number;
  fixedAmount: number;
  label: string;
  text: string;
}

export type PromotionReward =
  | { kind: "percentage"; value: number }
  | { kind: "fixed"; value: number }
  | { kind: "freeShipping" }
  | { kind: "buyXGetY" };

export type ProductOffer =
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "multiBuy";
      minimum: number;
      reward: PromotionReward;
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "buyXGetY";
      amountX: number;
      amountY: number;
      variantIdsX: string[];
      variantIdsY: string[];
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "minimumOrder";
      amount: number;
      reward: PromotionReward;
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "crossSell";
      role: "trigger" | "reward" | "orderTrigger";
      partnerVariantIds: string[];
      reward: PromotionReward;
    };

export function productNamesForVariants(
  variantIds: readonly string[],
  products: ReadonlyArray<{ name: string; variantIds: readonly string[] }>
): string[] {
  const wanted = new Set(variantIds);
  const names: string[] = [];

  for (const product of products) {
    if (product.variantIds.some((id) => wanted.has(id))) {
      names.push(product.name);
    }
  }

  return [...new Set(names)];
}

export type StorewideNotice =
  | { key: string; promotionId: string; name: string; kind: "freeShipping" }
  | { key: string; promotionId: string; name: string; kind: "orderFixed"; value: number }
  | { key: string; promotionId: string; name: string; kind: "orderPercentage"; value: number };

export function promotionReward(promotion: CatalogPromotion): PromotionReward {
  if (promotion.kind === "percentage") {
    return { kind: "percentage", value: promotion.value };
  }

  if (promotion.kind === "fixed") {
    return { kind: "fixed", value: promotion.value };
  }

  if (promotion.kind === "freeShipping") {
    return { kind: "freeShipping" };
  }

  return { kind: "buyXGetY" };
}

function isUnconditionalItemDiscount(promotion: CatalogPromotion): boolean {
  if (promotion.conditions.length > 0) {
    return false;
  }

  if (
    promotion.scope === "item" &&
    (promotion.kind === "percentage" || promotion.kind === "fixed")
  ) {
    return true;
  }

  return promotion.scope === "order" && promotion.kind === "percentage";
}

function matchesItemTarget(
  variantId: string,
  facetValueIds: readonly string[],
  promotion: CatalogPromotion
): boolean {
  const hasVariantScope = promotion.variantIds.length > 0;
  const hasFacetScope = promotion.facetValueIds.length > 0;

  if (!hasVariantScope && !hasFacetScope) {
    return true;
  }

  if (hasVariantScope && !promotion.variantIds.includes(variantId)) {
    return false;
  }

  if (hasFacetScope && !facetValueIds.some((id) => promotion.facetValueIds.includes(id))) {
    return false;
  }

  return true;
}

export function promotionsForVariant(
  variantId: string,
  facetValueIds: readonly string[],
  promotions: readonly CatalogPromotion[]
): CatalogPromotion[] {
  return promotions.filter(
    (promotion) =>
      isUnconditionalItemDiscount(promotion) &&
      matchesItemTarget(variantId, facetValueIds, promotion)
  );
}

export function applyCatalogPromotions(
  priceWithTax: number,
  promotions: readonly CatalogPromotion[]
): DiscountedPrice | null {
  if (priceWithTax <= 0 || promotions.length === 0) {
    return null;
  }

  let totalDiscount = 0;

  for (const promotion of promotions) {
    if (promotion.value <= 0) {
      continue;
    }

    if (promotion.kind === "percentage") {
      totalDiscount += Math.round((priceWithTax * promotion.value) / 100);
      continue;
    }

    if (promotion.kind === "fixed") {
      totalDiscount += Math.round(promotion.value);
    }
  }

  if (totalDiscount <= 0) {
    return null;
  }

  const discountedPrice = Math.max(0, priceWithTax - totalDiscount);
  const discountAmount = priceWithTax - discountedPrice;

  return {
    originalPrice: priceWithTax,
    discountedPrice,
    discountAmount,
    percentOff: Math.round((discountAmount / priceWithTax) * 100),
    labels: [...new Set(promotions.map((promotion) => promotion.name))],
  };
}

function badgeForMatched(
  matched: readonly CatalogPromotion[],
  currencyCode?: string,
  locale?: Locale
): SaleBadge | null {
  if (matched.length === 0) {
    return null;
  }

  const totalPercent = Math.min(
    100,
    Math.round(
      matched
        .filter((promotion) => promotion.kind === "percentage")
        .reduce((sum, promotion) => sum + promotion.value, 0)
    )
  );
  const totalFixed = Math.round(
    matched
      .filter((promotion) => promotion.kind === "fixed")
      .reduce((sum, promotion) => sum + promotion.value, 0)
  );

  if (totalPercent <= 0 && totalFixed <= 0) {
    return null;
  }

  const label = [...new Set(matched.map((promotion) => promotion.name))].join(" + ");

  if (totalPercent > 0) {
    return {
      percentOff: totalPercent,
      fixedAmount: totalFixed,
      label,
      text: `−${totalPercent}%`,
    };
  }

  const fixedText =
    currencyCode !== undefined && locale !== undefined
      ? `−${formatMoney(totalFixed, currencyCode, locale)}`
      : `−${totalFixed}`;

  return {
    percentOff: 0,
    fixedAmount: totalFixed,
    label,
    text: fixedText,
  };
}

export function productSaleBadge(
  product: Pick<CatalogProduct, "ordering" | "variantIds" | "facetValueIds">,
  promotions: readonly CatalogPromotion[],
  currencyCode?: string,
  locale?: Locale,
  selectedVariantId?: string
): SaleBadge | null {
  if (promotions.length === 0) {
    return null;
  }

  const variantIds =
    selectedVariantId === undefined
      ? product.ordering.kind === "ready-made"
        ? product.ordering.variants
            .filter((variant) => !variant.soldOut)
            .map((variant) => variant.id)
        : product.variantIds
      : [selectedVariantId];

  let best: SaleBadge | null = null;

  for (const variantId of variantIds) {
    const matched = promotionsForVariant(variantId, product.facetValueIds, promotions);
    const candidate = badgeForMatched(matched, currencyCode, locale);

    if (candidate === null) {
      continue;
    }

    if (
      best === null ||
      candidate.percentOff > best.percentOff ||
      (candidate.percentOff === best.percentOff && candidate.fixedAmount > best.fixedAmount)
    ) {
      best = candidate;
    }
  }

  return best;
}

export function storewidePromotions(promotions: readonly CatalogPromotion[]): StorewideNotice[] {
  const notices: StorewideNotice[] = [];

  for (const promotion of promotions) {
    if (promotion.conditions.length > 0) {
      continue;
    }

    if (promotion.kind === "freeShipping") {
      notices.push({
        key: `${promotion.id}-freeShipping`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "freeShipping",
      });
      continue;
    }

    if (promotion.scope === "order" && promotion.kind === "fixed" && promotion.value > 0) {
      notices.push({
        key: `${promotion.id}-orderFixed`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "orderFixed",
        value: promotion.value,
      });
      continue;
    }

    if (promotion.scope === "order" && promotion.kind === "percentage" && promotion.value > 0) {
      notices.push({
        key: `${promotion.id}-orderPercentage`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "orderPercentage",
        value: promotion.value,
      });
    }
  }

  return notices;
}

function variantSetForProduct(
  product: Pick<CatalogProduct, "ordering" | "variantIds">,
  selectedVariantId?: string
): string[] {
  if (selectedVariantId !== undefined) {
    return [selectedVariantId];
  }

  if (product.ordering.kind === "ready-made") {
    return product.ordering.variants
      .filter((variant) => !variant.soldOut)
      .map((variant) => variant.id);
  }

  return [...product.variantIds];
}

function matchesAnyVariant(ids: readonly string[], targets: readonly string[]): boolean {
  return ids.some((id) => targets.includes(id));
}

export function productConditionalOffers(
  product: Pick<CatalogProduct, "ordering" | "variantIds" | "facetValueIds">,
  promotions: readonly CatalogPromotion[],
  selectedVariantId?: string
): ProductOffer[] {
  const productVariants = variantSetForProduct(product, selectedVariantId);
  const offers: ProductOffer[] = [];

  for (const promotion of promotions) {
    if (promotion.conditions.length === 0) {
      continue;
    }

    const bxgy = promotion.conditions.find((condition) => condition.kind === "buyXGetY");

    if (bxgy !== undefined && bxgy.amountX !== null && bxgy.amountY !== null) {
      const relevant =
        matchesAnyVariant(productVariants, bxgy.variantIdsX) ||
        matchesAnyVariant(productVariants, bxgy.variantIdsY);

      if (relevant) {
        offers.push({
          key: `${promotion.id}-${promotion.kind}-${promotion.scope}-bxgy`,
          promotionId: promotion.id,
          name: promotion.name,
          kind: "buyXGetY",
          amountX: bxgy.amountX,
          amountY: bxgy.amountY,
          variantIdsX: bxgy.variantIdsX,
          variantIdsY: bxgy.variantIdsY,
        });
      }

      continue;
    }

    const multiBuyVariant = promotion.conditions.find(
      (condition) =>
        condition.kind === "containsProducts" &&
        condition.minimum !== null &&
        condition.minimum > 1 &&
        matchesAnyVariant(productVariants, condition.variantIds)
    );

    if (multiBuyVariant !== undefined && multiBuyVariant.minimum !== null) {
      offers.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-multibuy`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "multiBuy",
        minimum: multiBuyVariant.minimum,
        reward: promotionReward(promotion),
      });
      continue;
    }

    const multiBuyFacet = promotion.conditions.find(
      (condition) =>
        condition.kind === "hasFacetValues" &&
        condition.minimum !== null &&
        condition.minimum > 1 &&
        matchesAnyVariant(product.facetValueIds, condition.facetValueIds)
    );

    if (multiBuyFacet !== undefined && multiBuyFacet.minimum !== null) {
      offers.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-multibuy-facet`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "multiBuy",
        minimum: multiBuyFacet.minimum,
        reward: promotionReward(promotion),
      });
      continue;
    }

    const crossCondition = promotion.conditions.find(
      (condition) =>
        (condition.kind === "containsProducts" &&
          condition.minimum === 1 &&
          (matchesAnyVariant(productVariants, condition.variantIds) ||
            matchesAnyVariant(productVariants, promotion.variantIds))) ||
        (condition.kind === "hasFacetValues" &&
          condition.minimum === 1 &&
          (matchesAnyVariant(product.facetValueIds, condition.facetValueIds) ||
            matchesAnyVariant(product.facetValueIds, promotion.facetValueIds)))
    );

    if (crossCondition !== undefined) {
      const isTrigger =
        (crossCondition.kind === "containsProducts" &&
          matchesAnyVariant(productVariants, crossCondition.variantIds)) ||
        (crossCondition.kind === "hasFacetValues" &&
          matchesAnyVariant(product.facetValueIds, crossCondition.facetValueIds));
      const hasDistinctRewardVariants =
        promotion.scope === "item" && promotion.variantIds.length > 0;

      if (!hasDistinctRewardVariants) {
        offers.push({
          key: `${promotion.id}-${promotion.kind}-${promotion.scope}-order-trigger`,
          promotionId: promotion.id,
          name: promotion.name,
          kind: "crossSell",
          role: "orderTrigger",
          partnerVariantIds: [],
          reward: promotionReward(promotion),
        });
        continue;
      }

      offers.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-cross`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "crossSell",
        role: isTrigger ? "trigger" : "reward",
        partnerVariantIds: isTrigger ? promotion.variantIds : crossCondition.variantIds,
        reward: promotionReward(promotion),
      });
      continue;
    }

    const minOrder = promotion.conditions.find(
      (condition) => condition.kind === "minimumOrderAmount" && condition.amount !== null
    );

    if (
      minOrder !== undefined &&
      minOrder.amount !== null &&
      promotion.scope === "item" &&
      productVariants.some((variantId) =>
        matchesItemTarget(variantId, product.facetValueIds, promotion)
      )
    ) {
      offers.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-minorder`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "minimumOrder",
        amount: minOrder.amount,
        reward: promotionReward(promotion),
      });
    }
  }

  return offers;
}
