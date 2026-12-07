import { z } from "zod";
import { STOREFRONTS, isStorefrontCode, type StorefrontCode } from "../../shared/storefront";

/** The dialog's server call, as the admin API delivers it: GraphQL ids arrive
 * as strings, the price is the storefront currency's minor units (EUR cents).
 * The non-negative integer rule lives here, at the service boundary. */
export const AddToStorefrontInputSchema = z.object({
  productId: z.coerce.number().int().positive(),
  storefrontCode: z.string(),
  prices: z.array(
    z.object({
      variantId: z.coerce.number().int().positive(),
      price: z.int().nonnegative(),
    })
  ),
});

export type AddToStorefrontInput = z.output<typeof AddToStorefrontInputSchema>;

/** The price-edit dialog's server call, as the admin API delivers it — the
 * same boundary rules as the addition one: GraphQL ids arrive as strings, the
 * price is the storefront currency's minor units as a non-negative integer. */
export const SetStorefrontPricesInputSchema = z.object({
  productId: z.coerce.number().int().positive(),
  storefrontCode: z.string(),
  prices: z.array(
    z.object({
      variantId: z.coerce.number().int().positive(),
      price: z.int().nonnegative(),
    })
  ),
});

export type SetStorefrontPricesInput = z.output<typeof SetStorefrontPricesInputSchema>;

/** Every storefront code, in the record's order (HU first). */
export function storefrontCodes(): StorefrontCode[] {
  return Object.keys(STOREFRONTS).filter(isStorefrontCode);
}

/** The storefronts a ready-made product can be added to: every record entry
 * whose channel is a named one — the home channel (HU) needs no adding, its
 * products and variants are born into it. */
export function namedStorefrontCodes(): StorefrontCode[] {
  return storefrontCodes().filter((code) => STOREFRONTS[code].channel.type === "named");
}

/** The channel code behind a storefront — both channel kinds carry one. */
export function storefrontChannelCode(code: StorefrontCode): string {
  return STOREFRONTS[code].channel.code;
}

export interface StorefrontVariantMembership {
  variantId: number;
  assigned: boolean;
}

export interface StorefrontProductMembership {
  productAssigned: boolean;
  variants: readonly StorefrontVariantMembership[];
}

export type StorefrontAdditionPlan =
  { kind: "fully-in" } | { kind: "inconsistent" } | { kind: "add"; variantIds: number[] };

/** What adding the product to a storefront has to do, from its current
 * membership. `inconsistent` is the state the services cannot produce
 * (removing the last variant takes the product along); refusing it keeps a
 * surprising state from being silently "repaired". */
export function storefrontAdditionPlan(
  membership: StorefrontProductMembership
): StorefrontAdditionPlan {
  if (!membership.productAssigned && membership.variants.some((variant) => variant.assigned)) {
    return { kind: "inconsistent" };
  }

  const variantIds = membership.variants
    .filter((variant) => !variant.assigned)
    .map((variant) => variant.variantId);

  if (membership.productAssigned && variantIds.length === 0) {
    return { kind: "fully-in" };
  }

  return { kind: "add", variantIds };
}

export interface TypedVariantPrice {
  variantId: number;
  price: number;
}

export type StorefrontPriceError =
  | { kind: "foreign-variant"; variantId: number }
  | { kind: "duplicate-variant"; variantId: number }
  | { kind: "already-assigned"; variantId: number }
  | { kind: "missing-price"; variantId: number };

export type StorefrontPriceValidation =
  { kind: "valid"; prices: Map<number, number> } | { kind: "invalid"; error: StorefrontPriceError };

/** The typed prices must cover exactly the variants the addition plan is
 * missing: a price for a variant the storefront already has would change an
 * existing price through the wrong door (ADR 0023 decision 5 — the card's
 * price editing is the door for that), and a missing variant without a price
 * would enter the storefront unpriced. */
export function validateStorefrontPrices(
  plan: Extract<StorefrontAdditionPlan, { kind: "add" }>,
  productVariantIds: ReadonlySet<number>,
  prices: readonly TypedVariantPrice[]
): StorefrontPriceValidation {
  const typed = new Map<number, number>();

  for (const entry of prices) {
    if (!productVariantIds.has(entry.variantId)) {
      return { kind: "invalid", error: { kind: "foreign-variant", variantId: entry.variantId } };
    }

    if (typed.has(entry.variantId)) {
      return { kind: "invalid", error: { kind: "duplicate-variant", variantId: entry.variantId } };
    }

    if (!plan.variantIds.includes(entry.variantId)) {
      return { kind: "invalid", error: { kind: "already-assigned", variantId: entry.variantId } };
    }

    typed.set(entry.variantId, entry.price);
  }

  for (const variantId of plan.variantIds) {
    if (!typed.has(variantId)) {
      return { kind: "invalid", error: { kind: "missing-price", variantId } };
    }
  }

  return { kind: "valid", prices: typed };
}

export type StorefrontPriceEditError =
  | { kind: "empty" }
  | { kind: "foreign-variant"; variantId: number }
  | { kind: "duplicate-variant"; variantId: number }
  | { kind: "not-assigned"; variantId: number };

export type StorefrontPriceEditValidation =
  | { kind: "valid"; prices: Map<number, number> }
  | { kind: "invalid"; error: StorefrontPriceEditError };

/** The price edits must target variants the storefront already sells: at
 * least one price, each from the product, listed once, in the storefront's
 * channel. A variant the channel does not carry would either create a
 * stray price row or fail the storefront-side update — the addition dialog
 * is the way in. The price values themselves are the schema's non-negative
 * integers. */
export function validateStorefrontPriceEdits(
  productVariantIds: ReadonlySet<number>,
  assignedVariantIds: ReadonlySet<number>,
  prices: readonly TypedVariantPrice[]
): StorefrontPriceEditValidation {
  if (prices.length === 0) {
    return { kind: "invalid", error: { kind: "empty" } };
  }

  const typed = new Map<number, number>();

  for (const entry of prices) {
    if (!productVariantIds.has(entry.variantId)) {
      return { kind: "invalid", error: { kind: "foreign-variant", variantId: entry.variantId } };
    }

    if (typed.has(entry.variantId)) {
      return { kind: "invalid", error: { kind: "duplicate-variant", variantId: entry.variantId } };
    }

    if (!assignedVariantIds.has(entry.variantId)) {
      return { kind: "invalid", error: { kind: "not-assigned", variantId: entry.variantId } };
    }

    typed.set(entry.variantId, entry.price);
  }

  return { kind: "valid", prices: typed };
}
