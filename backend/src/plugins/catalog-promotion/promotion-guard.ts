import { PRODUCT_SET_ACTION_CODE, PRODUCT_SET_CONDITION_CODE } from "../product-set/set-codes";

export interface GuardOperation {
  code: string;
  args: ReadonlyArray<{ name: string; value: string }>;
}

export interface PromotionGuardInput {
  enabled: boolean;
  couponCode: string | null;
  perCustomerUsageLimit: number | null;
  conditions: readonly GuardOperation[];
  actions: readonly GuardOperation[];
}

function argValue(operation: GuardOperation, name: string): string | undefined {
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

function isProductSetPromotion(input: PromotionGuardInput): boolean {
  return (
    input.conditions.some((condition) => condition.code === PRODUCT_SET_CONDITION_CODE) ||
    input.actions.some((action) => action.code === PRODUCT_SET_ACTION_CODE)
  );
}

export function validatePromotionSave(input: PromotionGuardInput): string | null {
  if (isProductSetPromotion(input)) {
    return null;
  }

  if (input.perCustomerUsageLimit !== null) {
    return "Az ügyfelenkénti felhasználási korlát nem támogatott (a webáruházban nincs ügyfélfiók). Használd helyette a teljes felhasználási korlátot, vagy hagyd üresen.";
  }

  if (input.conditions.some((condition) => condition.code === "customer_group")) {
    return "Az ügyfélcsoport feltétel nem támogatott (a webáruházban nincs ügyfélfiók).";
  }

  if (input.actions.some((action) => action.code === "order_line_fixed_discount")) {
    return "A tételenkénti fix összegű kedvezmény nem támogatott (minden kosártételre levonódna). Használd helyette a rendelésszintű fix kedvezményt vagy a százalékos termékkedvezményt.";
  }

  if (input.enabled && input.actions.length === 0) {
    return "Adj meg legalább egy akciót (kedvezményt), különben a promóció nem csinál semmit.";
  }

  const hasBxgyCondition = input.conditions.some(
    (condition) => condition.code === "buy_x_get_y_free"
  );
  const hasBxgyAction = input.actions.some((action) => action.code === "buy_x_get_y_free");

  if (hasBxgyCondition !== hasBxgyAction) {
    return "A „Vegyél X-et, Y ajándék” feltételt és akciót együtt kell megadni.";
  }

  if (hasBxgyCondition && (input.conditions.length > 1 || input.actions.length > 1)) {
    return "A „Vegyél X-et, Y ajándék” promóció nem kombinálható más feltétellel vagy akcióval.";
  }

  const hasCoupon = input.couponCode !== null && input.couponCode.trim() !== "";

  if (!hasCoupon && input.conditions.length > 1) {
    return "Automatikus (kuponkód nélküli) promóción legfeljebb egy feltétel adható meg.";
  }

  if (!hasCoupon) {
    const facetCondition = input.conditions.find(
      (condition) => condition.code === "at_least_n_with_facets"
    );

    if (facetCondition !== undefined) {
      if (input.actions.some((action) => action.code === "products_percentage_discount")) {
        return "A jellemző-alapú feltétel nem kombinálható termék-alapú kedvezménnyel. Használd a jellemző-alapú kedvezményt vagy a termék-alapú feltételt.";
      }

      const facetAction = input.actions.find((action) => action.code === "facet_based_discount");

      if (facetAction !== undefined) {
        const condFacets = parseIdList(argValue(facetCondition, "facets")) ?? [];
        const actFacets = parseIdList(argValue(facetAction, "facets")) ?? [];
        const overlap = condFacets.filter((id) => actFacets.includes(id));

        if (condFacets.length > 0 && actFacets.length > 0 && overlap.length === 0) {
          return "A jellemző-alapú feltétel és kedvezmény eltérő jellemzőkre mutat — az áruház jelenleg csak azonos jellemzőkre szóló akciót támogat.";
        }
      }
    }

    const productCondition = input.conditions.find(
      (condition) => condition.code === "contains_products"
    );
    const productAction = input.actions.find(
      (action) => action.code === "products_percentage_discount"
    );

    if (productCondition !== undefined && productAction !== undefined) {
      const minimum = Number(argValue(productCondition, "minimum"));
      const condIds = parseIdList(argValue(productCondition, "productVariantIds")) ?? [];
      const actIds = parseIdList(argValue(productAction, "productVariantIds")) ?? [];

      if (minimum === 1 && condIds.length > 0 && actIds.length > 0) {
        const overlapCount = condIds.filter((id) => actIds.includes(id)).length;
        const identical = overlapCount === condIds.length && overlapCount === actIds.length;
        const disjoint = overlapCount === 0;

        if (!identical && !disjoint) {
          return "A feltételben és a kedvezményben megadott termékek csak részben egyeznek. Termékakciónál válaszd ki pontosan ugyanazokat a termékeket mindkét helyen, keresztértékesítésnél pedig teljesen különálló termékeket adj meg.";
        }
      }
    }
  }

  return null;
}
