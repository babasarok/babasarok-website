import type { CatalogPromotion } from "@/lib/catalog/mappers";
import { promotionReward, type PromotionReward } from "@/lib/catalog/promotions";
import type { Order } from "./schemas";

export type PromotionNudge =
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "spendMore";
      remaining: number;
      reward: PromotionReward;
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "addMoreQuantity";
      remaining: number;
      reward: PromotionReward;
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "addRewardItem";
      remainingY: number;
      variantIdsY: string[];
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "addTriggerItem";
      remainingX: number;
      amountY: number;
      variantIdsX: string[];
      variantIdsY: string[];
    }
  | {
      key: string;
      promotionId: string;
      name: string;
      kind: "crossSell";
      rewardVariantIds: string[];
      reward: PromotionReward;
    };

function isPromotionApplied(order: Order, promotionId: string): boolean {
  const source = `PROMOTION:${promotionId}`;

  if (order.discounts.some((d) => d.adjustmentSource === source && d.amountWithTax < 0)) {
    return true;
  }

  for (const line of order.lines) {
    if (line.discounts.some((d) => d.adjustmentSource === source && d.amountWithTax < 0)) {
      return true;
    }
  }

  for (const shippingLine of order.shippingLines) {
    if (
      (shippingLine.discounts ?? []).some(
        (d) => d.adjustmentSource === source && d.amountWithTax < 0
      )
    ) {
      return true;
    }
  }

  return false;
}

function variantQuantity(order: Order, variantIds: readonly string[]): number {
  let count = 0;

  for (const line of order.lines) {
    if (variantIds.includes(line.productVariant.id)) {
      count += line.quantity;
    }
  }

  return count;
}

function facetQuantity(
  order: Order,
  facetValueIds: readonly string[],
  facetsByVariantId: ReadonlyMap<string, readonly string[]>
): number {
  let count = 0;

  for (const line of order.lines) {
    const lineFacets = facetsByVariantId.get(line.productVariant.id);

    if (lineFacets !== undefined && lineFacets.some((id) => facetValueIds.includes(id))) {
      count += line.quantity;
    }
  }

  return count;
}

export function facetsByVariant(
  products: ReadonlyArray<{ variantIds: readonly string[]; facetValueIds: readonly string[] }>
): Map<string, readonly string[]> {
  const map = new Map<string, readonly string[]>();

  for (const product of products) {
    for (const variantId of product.variantIds) {
      map.set(variantId, product.facetValueIds);
    }
  }

  return map;
}

function orderSubtotalForCondition(order: Order, taxInclusive: boolean | null): number {
  return taxInclusive === false ? (order.subTotal ?? order.subTotalWithTax) : order.subTotalWithTax;
}

function arePromotionConditionsSatisfied(
  order: Order,
  promotion: CatalogPromotion,
  facetsByVariantId: ReadonlyMap<string, readonly string[]>
): boolean {
  for (const condition of promotion.conditions) {
    if (condition.kind === "minimumOrderAmount") {
      if (
        condition.amount === null ||
        orderSubtotalForCondition(order, condition.taxInclusive) < condition.amount
      ) {
        return false;
      }

      continue;
    }

    if (condition.kind === "containsProducts") {
      if (
        condition.minimum === null ||
        variantQuantity(order, condition.variantIds) < condition.minimum
      ) {
        return false;
      }

      continue;
    }

    if (condition.kind === "hasFacetValues") {
      if (
        condition.minimum === null ||
        facetQuantity(order, condition.facetValueIds, facetsByVariantId) < condition.minimum
      ) {
        return false;
      }

      continue;
    }

    return false;
  }

  return true;
}

function hasFreeShippingEarned(
  order: Order,
  promotions: readonly CatalogPromotion[],
  facetsByVariantId: ReadonlyMap<string, readonly string[]>
): boolean {
  if (order.shippingLines.length > 0 && order.shippingWithTax === 0) {
    return true;
  }

  for (const promotion of promotions) {
    if (promotion.kind !== "freeShipping") {
      continue;
    }

    if (
      isPromotionApplied(order, promotion.id) ||
      arePromotionConditionsSatisfied(order, promotion, facetsByVariantId)
    ) {
      return true;
    }
  }

  return false;
}

function deduplicateFreeShippingNudges(nudges: readonly PromotionNudge[]): PromotionNudge[] {
  let bestFreeShipping: (PromotionNudge & { kind: "spendMore" }) | null = null;

  for (const nudge of nudges) {
    if (nudge.kind !== "spendMore" || nudge.reward.kind !== "freeShipping") {
      continue;
    }

    if (bestFreeShipping === null || nudge.remaining < bestFreeShipping.remaining) {
      bestFreeShipping = nudge;
    }
  }

  if (bestFreeShipping === null) {
    return [...nudges];
  }

  return nudges.filter(
    (nudge) =>
      nudge.kind !== "spendMore" ||
      nudge.reward.kind !== "freeShipping" ||
      nudge === bestFreeShipping
  );
}

export function promotionNudges(
  order: Order,
  promotions: readonly CatalogPromotion[],
  facetsByVariantId: ReadonlyMap<string, readonly string[]> = new Map()
): PromotionNudge[] {
  if (order.lines.length === 0 || promotions.length === 0) {
    return [];
  }

  const freeShippingEarned = hasFreeShippingEarned(order, promotions, facetsByVariantId);
  const nudges: PromotionNudge[] = [];

  for (const promotion of promotions) {
    if (promotion.conditions.length === 0 || isPromotionApplied(order, promotion.id)) {
      continue;
    }

    if (promotion.kind === "freeShipping" && freeShippingEarned) {
      continue;
    }

    const bxgy = promotion.conditions.find((condition) => condition.kind === "buyXGetY");

    if (bxgy !== undefined && bxgy.amountX !== null && bxgy.amountY !== null) {
      const qtyX = variantQuantity(order, bxgy.variantIdsX);
      const qtyY = variantQuantity(order, bxgy.variantIdsY);

      if (qtyX >= bxgy.amountX && qtyY < bxgy.amountY) {
        nudges.push({
          key: `${promotion.id}-bxgy-y`,
          promotionId: promotion.id,
          name: promotion.name,
          kind: "addRewardItem",
          remainingY: bxgy.amountY - qtyY,
          variantIdsY: bxgy.variantIdsY,
        });
      } else if (qtyX > 0 && qtyX < bxgy.amountX) {
        nudges.push({
          key: `${promotion.id}-bxgy-x`,
          promotionId: promotion.id,
          name: promotion.name,
          kind: "addTriggerItem",
          remainingX: bxgy.amountX - qtyX,
          amountY: bxgy.amountY,
          variantIdsX: bxgy.variantIdsX,
          variantIdsY: bxgy.variantIdsY,
        });
      }

      continue;
    }

    let missingAmount: number | null = null;
    let missingQuantity: number | null = null;
    let unmetOtherCondition = false;
    let triggerMet = false;

    for (const condition of promotion.conditions) {
      if (condition.kind === "minimumOrderAmount" && condition.amount !== null) {
        const current = orderSubtotalForCondition(order, condition.taxInclusive);

        if (current < condition.amount) {
          missingAmount =
            missingAmount === null
              ? condition.amount - current
              : Math.max(missingAmount, condition.amount - current);
        }

        continue;
      }

      if (condition.kind === "containsProducts" && condition.minimum !== null) {
        const qty = variantQuantity(order, condition.variantIds);

        if (qty >= condition.minimum) {
          triggerMet = true;
        } else if (qty > 0) {
          missingQuantity =
            missingQuantity === null
              ? condition.minimum - qty
              : Math.max(missingQuantity, condition.minimum - qty);
        } else {
          unmetOtherCondition = true;
        }

        continue;
      }

      if (condition.kind === "hasFacetValues" && condition.minimum !== null) {
        const qty = facetQuantity(order, condition.facetValueIds, facetsByVariantId);

        if (qty >= condition.minimum) {
          triggerMet = true;
        } else if (qty > 0) {
          missingQuantity =
            missingQuantity === null
              ? condition.minimum - qty
              : Math.max(missingQuantity, condition.minimum - qty);
        } else {
          unmetOtherCondition = true;
        }
      }
    }

    if (unmetOtherCondition) {
      continue;
    }

    const reward = promotionReward(promotion);

    if (missingAmount !== null && missingQuantity === null) {
      nudges.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-spend`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "spendMore",
        remaining: missingAmount,
        reward,
      });
      continue;
    }

    if (missingQuantity !== null && missingAmount === null) {
      nudges.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-qty`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "addMoreQuantity",
        remaining: missingQuantity,
        reward,
      });
      continue;
    }

    if (
      triggerMet &&
      missingAmount === null &&
      missingQuantity === null &&
      promotion.scope === "item" &&
      promotion.variantIds.length > 0 &&
      variantQuantity(order, promotion.variantIds) === 0
    ) {
      nudges.push({
        key: `${promotion.id}-${promotion.kind}-${promotion.scope}-cross`,
        promotionId: promotion.id,
        name: promotion.name,
        kind: "crossSell",
        rewardVariantIds: promotion.variantIds,
        reward,
      });
    }
  }

  return deduplicateFreeShippingNudges(nudges);
}
