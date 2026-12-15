import type { ConfigurableOperation } from "@vendure/common/lib/generated-types";

export type CatalogPromotionKind = "percentage" | "fixed" | "freeShipping" | "buyXGetY";
export type CatalogPromotionScope = "item" | "order" | "shipping";
export type CatalogPromotionConditionKind =
  "minimumOrderAmount" | "containsProducts" | "hasFacetValues" | "buyXGetY";

export interface CatalogPromotionCondition {
  kind: CatalogPromotionConditionKind;
  amount: number | null;
  taxInclusive: boolean | null;
  minimum: number | null;
  variantIds: string[];
  facetValueIds: string[];
  amountX: number | null;
  variantIdsX: string[];
  amountY: number | null;
  variantIdsY: string[];
}

export interface CatalogPromotionProjection {
  id: string;
  name: string;
  kind: CatalogPromotionKind;
  scope: CatalogPromotionScope;
  value: number;
  variantIds: string[];
  facetValueIds: string[];
  conditions: CatalogPromotionCondition[];
}

export interface PromotionCandidate {
  id: string | number;
  name: string;
  enabled: boolean;
  deletedAt: Date | null;
  couponCode: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  exhausted?: boolean;
  channelIds: ReadonlyArray<string | number>;
  conditions: readonly ConfigurableOperation[];
  actions: readonly ConfigurableOperation[];
}

const PRODUCTS_PERCENTAGE_ACTION = "products_percentage_discount";
const FACET_PERCENTAGE_ACTION = "facet_based_discount";
const ORDER_LINE_FIXED_ACTION = "order_line_fixed_discount";
const ORDER_PERCENTAGE_ACTION = "order_percentage_discount";
const ORDER_FIXED_ACTION = "order_fixed_discount";
const FREE_SHIPPING_ACTION = "free_shipping";
const BUY_X_GET_Y_ACTION = "buy_x_get_y_free";

const MINIMUM_ORDER_AMOUNT_CONDITION = "minimum_order_amount";
const CONTAINS_PRODUCTS_CONDITION = "contains_products";
const HAS_FACETS_CONDITION = "at_least_n_with_facets";
const BUY_X_GET_Y_CONDITION = "buy_x_get_y_free";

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

function parseBoolean(raw: string | undefined): boolean {
  return raw === "true";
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
  if (!promotion.enabled || promotion.deletedAt !== null || promotion.exhausted === true) {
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

function emptyCondition(kind: CatalogPromotionConditionKind): CatalogPromotionCondition {
  return {
    kind,
    amount: null,
    taxInclusive: null,
    minimum: null,
    variantIds: [],
    facetValueIds: [],
    amountX: null,
    variantIdsX: [],
    amountY: null,
    variantIdsY: [],
  };
}

function parseConditions(
  conditions: readonly ConfigurableOperation[]
): CatalogPromotionCondition[] | null {
  const parsed: CatalogPromotionCondition[] = [];

  for (const condition of conditions) {
    if (condition.code === MINIMUM_ORDER_AMOUNT_CONDITION) {
      const amount = parseNumber(argValue(condition, "amount"));

      if (amount === null || amount <= 0) {
        return null;
      }

      parsed.push({
        ...emptyCondition("minimumOrderAmount"),
        amount: Math.round(amount),
        taxInclusive: parseBoolean(argValue(condition, "taxInclusive")),
      });
      continue;
    }

    if (condition.code === CONTAINS_PRODUCTS_CONDITION) {
      const minimum = parseNumber(argValue(condition, "minimum"));
      const ids = parseIdList(argValue(condition, "productVariantIds"));

      if (minimum === null || minimum < 1 || ids === null || ids.length === 0) {
        return null;
      }

      parsed.push({
        ...emptyCondition("containsProducts"),
        minimum: Math.round(minimum),
        variantIds: ids,
      });
      continue;
    }

    if (condition.code === HAS_FACETS_CONDITION) {
      const minimum = parseNumber(argValue(condition, "minimum"));
      const ids = parseIdList(argValue(condition, "facets"));

      if (minimum === null || minimum < 1 || ids === null || ids.length === 0) {
        return null;
      }

      parsed.push({
        ...emptyCondition("hasFacetValues"),
        minimum: Math.round(minimum),
        facetValueIds: ids,
      });
      continue;
    }

    if (condition.code === BUY_X_GET_Y_CONDITION) {
      const amountX = parseNumber(argValue(condition, "amountX"));
      const amountY = parseNumber(argValue(condition, "amountY"));
      const variantIdsX = parseIdList(argValue(condition, "variantIdsX"));
      const variantIdsY = parseIdList(argValue(condition, "variantIdsY"));

      if (
        amountX === null ||
        amountX < 1 ||
        amountY === null ||
        amountY < 1 ||
        variantIdsX === null ||
        variantIdsX.length === 0 ||
        variantIdsY === null ||
        variantIdsY.length === 0
      ) {
        return null;
      }

      parsed.push({
        ...emptyCondition("buyXGetY"),
        amountX: Math.round(amountX),
        variantIdsX,
        amountY: Math.round(amountY),
        variantIdsY,
      });
      continue;
    }

    return null;
  }

  return parsed;
}

interface SingleItemScope {
  variantIds: string[] | null;
  facetValueIds: string[] | null;
}

function singleItemScope(conditions: readonly CatalogPromotionCondition[]): SingleItemScope | null {
  let variantIds: string[] | null = null;
  let facetValueIds: string[] | null = null;

  for (const condition of conditions) {
    if (condition.kind === "containsProducts" && condition.minimum === 1) {
      variantIds = intersect(variantIds, condition.variantIds);
      continue;
    }

    if (condition.kind === "hasFacetValues" && condition.minimum === 1) {
      facetValueIds = intersect(facetValueIds, condition.facetValueIds);
      continue;
    }

    return null;
  }

  return { variantIds, facetValueIds };
}

function projectSinglePromotion(promotion: PromotionCandidate): CatalogPromotionProjection[] {
  const conditions = parseConditions(promotion.conditions);

  if (conditions === null) {
    return [];
  }

  const singleScope = singleItemScope(conditions);
  const results: CatalogPromotionProjection[] = [];

  for (const action of promotion.actions) {
    if (action.code === PRODUCTS_PERCENTAGE_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));
      const actionVariants = parseIdList(argValue(action, "productVariantIds"));

      if (
        discount === null ||
        discount <= 0 ||
        actionVariants === null ||
        actionVariants.length === 0
      ) {
        continue;
      }

      if (singleScope !== null) {
        const intersected = intersect(singleScope.variantIds, actionVariants);

        if (
          intersected.length > 0 &&
          (singleScope.facetValueIds === null || singleScope.facetValueIds.length > 0)
        ) {
          results.push({
            id: String(promotion.id),
            name: promotion.name,
            kind: "percentage",
            scope: "item",
            value: discount,
            variantIds: intersected,
            facetValueIds: singleScope.facetValueIds ?? [],
            conditions: [],
          });
          continue;
        }
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "percentage",
        scope: "item",
        value: discount,
        variantIds: actionVariants,
        facetValueIds: [],
        conditions,
      });
      continue;
    }

    if (action.code === FACET_PERCENTAGE_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));
      const actionFacets = parseIdList(argValue(action, "facets"));

      if (
        discount === null ||
        discount <= 0 ||
        actionFacets === null ||
        actionFacets.length === 0
      ) {
        continue;
      }

      if (singleScope !== null) {
        const intersected = intersect(singleScope.facetValueIds, actionFacets);

        if (
          intersected.length > 0 &&
          (singleScope.variantIds === null || singleScope.variantIds.length > 0)
        ) {
          results.push({
            id: String(promotion.id),
            name: promotion.name,
            kind: "percentage",
            scope: "item",
            value: discount,
            variantIds: singleScope.variantIds ?? [],
            facetValueIds: intersected,
            conditions: [],
          });
          continue;
        }
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "percentage",
        scope: "item",
        value: discount,
        variantIds: [],
        facetValueIds: actionFacets,
        conditions,
      });
      continue;
    }

    if (action.code === ORDER_LINE_FIXED_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));

      if (discount === null || discount <= 0) {
        continue;
      }

      if (singleScope !== null) {
        const variantsValid = singleScope.variantIds === null || singleScope.variantIds.length > 0;
        const facetsValid =
          singleScope.facetValueIds === null || singleScope.facetValueIds.length > 0;

        if (variantsValid && facetsValid) {
          results.push({
            id: String(promotion.id),
            name: promotion.name,
            kind: "fixed",
            scope: "item",
            value: Math.round(discount),
            variantIds: singleScope.variantIds ?? [],
            facetValueIds: singleScope.facetValueIds ?? [],
            conditions: [],
          });
          continue;
        }
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "fixed",
        scope: "item",
        value: Math.round(discount),
        variantIds: [],
        facetValueIds: [],
        conditions,
      });
      continue;
    }

    if (action.code === ORDER_PERCENTAGE_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));

      if (discount === null || discount <= 0) {
        continue;
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "percentage",
        scope: "order",
        value: discount,
        variantIds: [],
        facetValueIds: [],
        conditions,
      });
      continue;
    }

    if (action.code === ORDER_FIXED_ACTION) {
      const discount = parseNumber(argValue(action, "discount"));

      if (discount === null || discount <= 0) {
        continue;
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "fixed",
        scope: "order",
        value: Math.round(discount),
        variantIds: [],
        facetValueIds: [],
        conditions,
      });
      continue;
    }

    if (action.code === FREE_SHIPPING_ACTION) {
      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "freeShipping",
        scope: "shipping",
        value: 0,
        variantIds: [],
        facetValueIds: [],
        conditions,
      });
      continue;
    }

    if (action.code === BUY_X_GET_Y_ACTION) {
      const bxgy = conditions.find((condition) => condition.kind === "buyXGetY");

      if (bxgy === undefined) {
        continue;
      }

      results.push({
        id: String(promotion.id),
        name: promotion.name,
        kind: "buyXGetY",
        scope: "item",
        value: 0,
        variantIds: bxgy.variantIdsY,
        facetValueIds: [],
        conditions,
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
