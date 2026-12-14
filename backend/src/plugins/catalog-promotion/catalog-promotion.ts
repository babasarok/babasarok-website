import type { ConfigurableOperation } from "@vendure/common/lib/generated-types";

export interface CatalogPromotionProjection {
  id: string;
  name: string;
  kind: "percentage";
  value: number;
  variantIds: string[];
  facetValueIds: string[];
}

export interface PromotionCandidate {
  id: string | number;
  name: string;
  enabled: boolean;
  deletedAt: Date | null;
  couponCode: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  channelIds: ReadonlyArray<string | number>;
  conditions: readonly ConfigurableOperation[];
  actions: readonly ConfigurableOperation[];
}

const PRODUCTS_PERCENTAGE_ACTION = "products_percentage_discount";
const FACET_PERCENTAGE_ACTION = "facet_based_discount";
const CONTAINS_PRODUCTS_CONDITION = "contains_products";
const HAS_FACETS_CONDITION = "at_least_n_with_facets";

function argValue(operation: ConfigurableOperation, name: string): string | undefined {
  return operation.args.find((arg) => arg.name === name)?.value;
}

function parseIdList(raw: string | undefined): string[] | null {
  if (raw === undefined) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return null;
    }

    const ids: string[] = [];

    for (const entry of parsed) {
      if (typeof entry !== "string" && typeof entry !== "number") {
        return null;
      }

      ids.push(String(entry));
    }

    return [...new Set(ids)];
  } catch {
    return null;
  }
}

function parseNumber(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") {
    return null;
  }

  const parsed = Number(raw);

  if (!Number.isFinite(parsed)) {
    return null;
  }

  return parsed;
}

function intersect(existing: string[] | null, next: string[]): string[] {
  if (existing === null) {
    return next;
  }

  const allowed = new Set(next);

  return existing.filter((id) => allowed.has(id));
}

function isActiveInChannel(
  promotion: PromotionCandidate,
  channelId: string | number,
  now: Date
): boolean {
  if (!promotion.enabled || promotion.deletedAt !== null) {
    return false;
  }

  if (promotion.couponCode !== null && promotion.couponCode.trim() !== "") {
    return false;
  }

  const inChannel = promotion.channelIds.some((id) => String(id) === String(channelId));

  if (!inChannel) {
    return false;
  }

  if (promotion.startsAt !== null && promotion.startsAt > now) {
    return false;
  }

  if (promotion.endsAt !== null && promotion.endsAt <= now) {
    return false;
  }

  return true;
}

interface ScopeConstraints {
  variantIds: string[] | null;
  facetValueIds: string[] | null;
}

function conditionScope(conditions: readonly ConfigurableOperation[]): ScopeConstraints | null {
  let variantIds: string[] | null = null;
  let facetValueIds: string[] | null = null;

  for (const condition of conditions) {
    if (condition.code === CONTAINS_PRODUCTS_CONDITION) {
      const minimum = parseNumber(argValue(condition, "minimum"));
      const ids = parseIdList(argValue(condition, "productVariantIds"));

      if (minimum === null || minimum > 1 || minimum < 1 || ids === null) {
        return null;
      }

      variantIds = intersect(variantIds, ids);
      continue;
    }

    if (condition.code === HAS_FACETS_CONDITION) {
      const minimum = parseNumber(argValue(condition, "minimum"));
      const ids = parseIdList(argValue(condition, "facets"));

      if (minimum === null || minimum > 1 || minimum < 1 || ids === null) {
        return null;
      }

      facetValueIds = intersect(facetValueIds, ids);
      continue;
    }

    return null;
  }

  return { variantIds, facetValueIds };
}

function projectSinglePromotion(promotion: PromotionCandidate): CatalogPromotionProjection[] {
  const scope = conditionScope(promotion.conditions);

  if (scope === null) {
    return [];
  }

  const results: CatalogPromotionProjection[] = [];

  for (const action of promotion.actions) {
    if (action.code === PRODUCTS_PERCENTAGE_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));
      const actionVariants = parseIdList(argValue(action, "productVariantIds"));

      if (discount === null || discount <= 0 || actionVariants === null) {
        continue;
      }

      const variantIds = intersect(scope.variantIds, actionVariants);

      if (variantIds.length === 0) {
        continue;
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "percentage",
        value: discount,
        variantIds,
        facetValueIds: scope.facetValueIds ?? [],
      });
      continue;
    }

    if (action.code === FACET_PERCENTAGE_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));
      const actionFacets = parseIdList(argValue(action, "facets"));

      if (discount === null || discount <= 0 || actionFacets === null) {
        continue;
      }

      const facetValueIds = intersect(scope.facetValueIds, actionFacets);

      if (facetValueIds.length === 0) {
        continue;
      }

      if (scope.variantIds !== null && scope.variantIds.length === 0) {
        continue;
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "percentage",
        value: discount,
        variantIds: scope.variantIds ?? [],
        facetValueIds,
      });
    }
  }

  return results;
}

export function projectCatalogPromotions(
  promotions: readonly PromotionCandidate[],
  channelId: string | number,
  now: Date
): CatalogPromotionProjection[] {
  return promotions
    .filter((promotion) => isActiveInChannel(promotion, channelId, now))
    .flatMap((promotion) => projectSinglePromotion(promotion));
}
