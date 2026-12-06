import { z } from "zod";

export const STOREFRONT_OVERRIDE_COOKIE = "babasarok-storefront";
export const StorefrontOverrideCookieSchema = z.enum(["hu", "eur"]);
export const StorefrontCodeSchema = StorefrontOverrideCookieSchema;

export type StorefrontCode = z.output<typeof StorefrontCodeSchema>;

export const StorefrontSelectionSchema = z.discriminatedUnion("storefront", [
  z.object({ storefront: z.literal("hu"), currency: z.literal("HUF") }),
  z.object({
    storefront: z.literal("eur"),
    currency: z.literal("EUR"),
    token: z.string().min(1),
  }),
]);

export const StorefrontResponseSchema = z.union([
  StorefrontSelectionSchema,
  z.object({ storefront: z.null() }),
]);

export type StorefrontSelection = z.output<typeof StorefrontSelectionSchema>;
export type StorefrontResponse = z.output<typeof StorefrontResponseSchema>;
export type StorefrontState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; selection: StorefrontSelection };

/** The delivery countries each storefront's checkout offers — mirrors the
 * backend's STOREFRONTS.deliveryCountries. */
export const DELIVERY_COUNTRIES: Record<StorefrontCode, readonly string[]> = {
  hu: ["HU"],
  eur: ["SK"],
};

export function deliveryCountries(state: StorefrontState): readonly string[] {
  if (state.status !== "ready") {
    return [...DELIVERY_COUNTRIES.hu, ...DELIVERY_COUNTRIES.eur];
  }

  return DELIVERY_COUNTRIES[state.selection.storefront];
}

export function deliveryCountry(state: StorefrontState): string | undefined {
  if (state.status !== "ready") {
    return undefined;
  }

  return DELIVERY_COUNTRIES[state.selection.storefront][0];
}

const CountryCodeSchema = z.string().regex(/^[A-Z]{2}$/);

function selectionFor(
  storefront: StorefrontCode,
  eurToken: string | undefined
): StorefrontResponse {
  if (storefront === "hu") {
    return { storefront, currency: "HUF" };
  }

  if (eurToken === undefined || eurToken.trim().length === 0) {
    return { storefront: null };
  }

  return { storefront, currency: "EUR", token: eurToken };
}

export function resolveStorefrontResponse(
  country: string | undefined,
  overrideCookie: string | undefined,
  eurToken?: string
): StorefrontResponse {
  const override = StorefrontOverrideCookieSchema.safeParse(overrideCookie);

  if (override.success) {
    return selectionFor(override.data, eurToken);
  }

  if (country === undefined) {
    return { storefront: null };
  }

  const countryCode = country.toUpperCase();
  const parsedCountry = CountryCodeSchema.safeParse(countryCode);

  if (!parsedCountry.success || countryCode === "XX") {
    return { storefront: null };
  }

  return selectionFor(countryCode === "HU" ? "hu" : "eur", eurToken);
}
