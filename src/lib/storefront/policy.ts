import { z } from "zod";
import { STOREFRONTS } from "@babasarok/storefront";

export const STOREFRONT_OVERRIDE_COOKIE = "babasarok-storefront";
export const StorefrontOverrideCookieSchema = z.enum(["hu", "eur"]);
export const StorefrontCodeSchema = StorefrontOverrideCookieSchema;

export type StorefrontCode = z.output<typeof StorefrontCodeSchema>;

export const StorefrontSelectionSchema = z.discriminatedUnion("storefront", [
  z.object({
    storefront: z.literal("hu"),
    currency: z.literal("HUF"),
    token: z.string().min(1),
  }),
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

export const HU_SELECTION: StorefrontSelection = {
  storefront: "hu",
  currency: "HUF",
  token: STOREFRONTS.hu.channel.token,
};

export type StorefrontState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; selection: StorefrontSelection };

export const STOREFRONT_CODES = ["hu", "eur"] as const satisfies readonly StorefrontCode[];

/** The delivery countries each storefront's checkout offers — mirrors the
 * backend's STOREFRONTS.deliveryCountries. */
export const DELIVERY_COUNTRIES = {
  hu: ["HU"],
  eur: ["SK"],
} as const satisfies Record<StorefrontCode, readonly string[]>;

export type DeliveryCountry = (typeof DELIVERY_COUNTRIES)[StorefrontCode][number];

export function deliveryCountry(state: StorefrontState): string | undefined {
  if (state.status !== "ready") {
    return undefined;
  }

  return DELIVERY_COUNTRIES[state.selection.storefront][0];
}

const CountryCodeSchema = z.string().regex(/^[A-Z]{2}$/);

export interface RegionCountry {
  country: DeliveryCountry;
  storefront: StorefrontCode;
}

/** The countries a visitor can pick in the region dialog, each with the
 * storefront it leads to. */
export function regionCountries(): RegionCountry[] {
  return STOREFRONT_CODES.flatMap((storefront) =>
    DELIVERY_COUNTRIES[storefront].map((country) => ({ country, storefront }))
  );
}

export function storefrontForCountry(country: string): StorefrontCode | undefined {
  const parsed = CountryCodeSchema.safeParse(country.toUpperCase());

  if (!parsed.success) {
    return undefined;
  }

  for (const storefront of STOREFRONT_CODES) {
    const countries: readonly string[] = DELIVERY_COUNTRIES[storefront];

    if (countries.includes(parsed.data)) {
      return storefront;
    }
  }

  return undefined;
}

function selectionFor(
  storefront: StorefrontCode,
  eurToken: string | undefined
): StorefrontResponse {
  if (storefront === "hu") {
    return HU_SELECTION;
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

  const storefront = storefrontForCountry(country);

  if (storefront === undefined) {
    return { storefront: null };
  }

  return selectionFor(storefront, eurToken);
}
