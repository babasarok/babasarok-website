import { isDeepStrictEqual } from "node:util";
import type { ApiType } from "@vendure/core";
import { z } from "zod";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";

const STOREFRONT_CHANNEL_CODES = Object.values(STOREFRONTS).map(
  (storefront) => storefront.channel.code
);

const STOREFRONT_CHANNEL_LIST = STOREFRONT_CHANNEL_CODES.map((code) => `„${code}”`).join(" vagy ");

const DEFAULT_CHANNEL_CREATIONS = new Set([
  "createDraftOrder",
  "createPaymentMethod",
  "createPromotion",
  "createShippingMethod",
  "createStockLocation",
  "duplicateEntity",
]);

export const DEFAULT_CHANNEL_CREATION_REFUSAL =
  "Az alapértelmezett csatorna az áruházak közös nézete: ami itt jön létre, egyik áruházban sem jelenik meg. " +
  `Hozd létre a(z) ${STOREFRONT_CHANNEL_LIST} csatornában — a csatornát a bal oldali menü csatornaválasztójában váltod.`;

export const DEFAULT_CHANNEL_PRICE_REFUSAL =
  "Az alapértelmezett csatorna az áruházak közös nézete: az itt megadott ár egyik áruházban sem jelenik meg. " +
  "A késztermék árait a termék oldalán, az „Áruházak” kártyán add meg áruházanként; a konfigurátoros termékét a definíció szerkesztőjében.";

export const DEFAULT_CHANNEL_SETTINGS_REFUSAL =
  "Az alapértelmezett csatorna az áruházak közös nézete: a pénznem, az áfa, a zónák, a készlet és az egyéni mezők " +
  "beállítása itt egyik áruházra sem hat. " +
  `Ezeket a(z) ${STOREFRONT_CHANNEL_LIST} csatorna beállításainál add meg; itt csak a nyelvek módosíthatók.`;

/** Created in the default channel and assigned to the storefronts from
 * there: products through the storefront card, facets and collections
 * through the stock "assign to channel" action (ADR 0025). */
const CATALOG_ENTITIES = new Set(["Product", "Facet", "Collection"]);

export interface ChannelRequest {
  apiType: ApiType;
  operation: string;
  fieldName: string;
  storefront: StorefrontCode | null;
  /** `duplicateEntity`'s entity name; catalog entities are created here (ADR 0025). */
  duplicatedEntityName: string | null;
}

/**
 * The default channel is the admin superset no storefront sells from (ADR
 * 0025): the shop API refuses it, and the admin API refuses creating there
 * what would reach no storefront. The catalog — products, their media and
 * option groups, facets and collections — is created here and assigned to
 * the storefronts from here.
 */
export function defaultChannelRefusal(request: ChannelRequest): string | undefined {
  if (request.storefront !== null) {
    return undefined;
  }

  if (request.apiType === "shop") {
    return (
      "This request names no storefront channel: send the vendure-token header of a storefront " +
      `channel (${STOREFRONT_CHANNEL_CODES.join(", ")}).`
    );
  }

  if (request.operation !== "Mutation" || !DEFAULT_CHANNEL_CREATIONS.has(request.fieldName)) {
    return undefined;
  }

  if (
    request.fieldName === "duplicateEntity" &&
    request.duplicatedEntityName !== null &&
    CATALOG_ENTITIES.has(request.duplicatedEntityName)
  ) {
    return undefined;
  }

  return DEFAULT_CHANNEL_CREATION_REFUSAL;
}

export const DuplicateEntityArgsSchema = z.object({ input: z.object({ entityName: z.string() }) });

const IdSchema = z.union([z.string(), z.number()]).transform(String);

const VariantPriceInputSchema = z.object({
  id: IdSchema,
  price: z.number().nullish(),
  prices: z
    .array(
      z.object({
        currencyCode: z.string(),
        price: z.number(),
        delete: z.boolean().nullish(),
      })
    )
    .nullish(),
});

export type VariantPriceInput = z.output<typeof VariantPriceInputSchema>;

export const UpdateVariantArgsSchema = z.object({ input: VariantPriceInputSchema });
export const UpdateVariantsArgsSchema = z.object({ input: z.array(VariantPriceInputSchema) });

export interface StoredVariantPrice {
  variantId: string;
  currencyCode: string;
  price: number;
}

function storedPrice(
  stored: readonly StoredVariantPrice[],
  variantId: string,
  currencyCode: string
): number | undefined {
  return stored.find((row) => row.variantId === variantId && row.currencyCode === currencyCode)
    ?.price;
}

/** Whether saving the variant inputs would change any price stored in the
 * channel; `price` without a currency is the channel's default currency. */
export function changesVariantPrices(
  inputs: readonly VariantPriceInput[],
  stored: readonly StoredVariantPrice[],
  defaultCurrencyCode: string
): boolean {
  return inputs.some((input) => {
    const typedPrice = input.price ?? undefined;

    if (
      typedPrice !== undefined &&
      storedPrice(stored, input.id, defaultCurrencyCode) !== typedPrice
    ) {
      return true;
    }

    return (input.prices ?? []).some((entry) => {
      const current = storedPrice(stored, input.id, entry.currencyCode);

      if (entry.delete === true) {
        return current !== undefined;
      }

      return current !== entry.price;
    });
  });
}

export const UpdateChannelArgsSchema = z.object({
  input: z.object({
    id: IdSchema,
    availableCurrencyCodes: z.array(z.string()).nullish(),
    currencyCode: z.string().nullish(),
    defaultCurrencyCode: z.string().nullish(),
    pricesIncludeTax: z.boolean().nullish(),
    defaultTaxZoneId: IdSchema.nullish(),
    defaultShippingZoneId: IdSchema.nullish(),
    outOfStockThreshold: z.number().nullish(),
    trackInventory: z.boolean().nullish(),
    customFields: z.record(z.string(), z.unknown()).nullish(),
  }),
});

export type ChannelSettingsInput = z.output<typeof UpdateChannelArgsSchema>["input"];

export interface StoredChannelSettings {
  availableCurrencyCodes: readonly string[];
  defaultCurrencyCode: string;
  pricesIncludeTax: boolean;
  defaultTaxZoneId: string | null;
  defaultShippingZoneId: string | null;
  outOfStockThreshold: number;
  trackInventory: boolean;
  customFields: Record<string, unknown>;
}

/** Whether saving the channel input would change a setting the storefronts
 * read from their own channel; languages and identity fields are not among
 * them. */
export function changesStorefrontSettings(
  input: ChannelSettingsInput,
  stored: StoredChannelSettings
): boolean {
  const settings: Array<[unknown, unknown]> = [
    [input.availableCurrencyCodes?.toSorted(), stored.availableCurrencyCodes.toSorted()],
    [input.currencyCode, stored.defaultCurrencyCode],
    [input.defaultCurrencyCode, stored.defaultCurrencyCode],
    [input.pricesIncludeTax, stored.pricesIncludeTax],
    [input.defaultTaxZoneId, stored.defaultTaxZoneId],
    [input.defaultShippingZoneId, stored.defaultShippingZoneId],
    [input.outOfStockThreshold, stored.outOfStockThreshold],
    [input.trackInventory, stored.trackInventory],
  ];
  const changesSetting = settings.some(
    ([typed, current]) =>
      typed !== undefined && typed !== null && !isDeepStrictEqual(typed, current)
  );

  if (changesSetting) {
    return true;
  }

  return Object.entries(input.customFields ?? {}).some(
    ([key, typed]) =>
      typed !== undefined && !isDeepStrictEqual(typed, stored.customFields[key] ?? null)
  );
}
