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
  label: string;
  text: string;
}

function matchesPromotion(
  variantId: string,
  facetValueIds: readonly string[],
  promotion: CatalogPromotion
): boolean {
  const hasVariantScope = promotion.variantIds.length > 0;
  const hasFacetScope = promotion.facetValueIds.length > 0;

  if (!hasVariantScope && !hasFacetScope) {
    return false;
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
  return promotions.filter((promotion) => matchesPromotion(variantId, facetValueIds, promotion));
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
    if (promotion.value > 0) {
      totalDiscount += Math.round((priceWithTax * promotion.value) / 100);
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

export function productSaleBadge(
  product: Pick<CatalogProduct, "ordering" | "variantIds" | "facetValueIds">,
  promotions: readonly CatalogPromotion[]
): SaleBadge | null {
  if (promotions.length === 0) {
    return null;
  }

  const variantIds =
    product.ordering.kind === "ready-made"
      ? product.ordering.variants.filter((variant) => !variant.soldOut).map((variant) => variant.id)
      : product.variantIds;

  let best: SaleBadge | null = null;

  for (const variantId of variantIds) {
    const matched = promotionsForVariant(variantId, product.facetValueIds, promotions);

    if (matched.length === 0) {
      continue;
    }

    const totalPercent = Math.min(
      100,
      Math.round(matched.reduce((sum, promotion) => sum + promotion.value, 0))
    );

    if (totalPercent <= 0) {
      continue;
    }

    if (best === null || totalPercent > best.percentOff) {
      best = {
        percentOff: totalPercent,
        label: matched[0].name,
        text: `−${totalPercent}%`,
      };
    }
  }

  return best;
}
