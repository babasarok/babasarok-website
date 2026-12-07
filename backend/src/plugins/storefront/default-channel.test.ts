import { describe, expect, it } from "vitest";
import {
  changesStorefrontSettings,
  changesVariantPrices,
  DEFAULT_CHANNEL_CREATION_REFUSAL,
  defaultChannelRefusal,
  UpdateChannelArgsSchema,
  UpdateVariantArgsSchema,
  type ChannelSettingsInput,
  type StoredChannelSettings,
  type VariantPriceInput,
} from "./default-channel";

describe("default channel refusal", () => {
  it("refuses every shop request outside a storefront channel", () => {
    expect(
      defaultChannelRefusal({
        apiType: "shop",
        operation: "Query",
        fieldName: "activeOrder",
        storefront: null,
        duplicatedEntityName: null,
      })
    ).toBe(
      "This request names no storefront channel: send the vendure-token header of a storefront channel (hu, eur)."
    );
  });

  it.each(["hu", "eur"] as const)("allows shop requests in the %s storefront", (storefront) => {
    expect(
      defaultChannelRefusal({
        apiType: "shop",
        operation: "Query",
        fieldName: "activeOrder",
        storefront,
        duplicatedEntityName: null,
      })
    ).toBeUndefined();
  });

  it.each(["createPromotion", "createShippingMethod", "createDraftOrder", "duplicateEntity"])(
    "refuses %s in the default channel, naming the storefront channels",
    (fieldName) => {
      expect(
        defaultChannelRefusal({
          apiType: "admin",
          operation: "Mutation",
          fieldName,
          storefront: null,
          duplicatedEntityName: null,
        })
      ).toBe(DEFAULT_CHANNEL_CREATION_REFUSAL);
      expect(DEFAULT_CHANNEL_CREATION_REFUSAL).toContain("„hu” vagy „eur”");
    }
  );

  it("allows reading, product edits and order work in the default channel", () => {
    for (const [operation, fieldName] of [
      ["Query", "orders"],
      ["Mutation", "transitionOrderToState"],
      ["Mutation", "updateProduct"],
      ["Mutation", "updateProductVariants"],
    ]) {
      expect(
        defaultChannelRefusal({
          apiType: "admin",
          operation,
          fieldName,
          storefront: null,
          duplicatedEntityName: null,
        })
      ).toBeUndefined();
    }
  });

  it.each([
    "createAssets",
    "createProductOptionGroup",
    "createProductOption",
    "createFacet",
    "createFacetValues",
    "createCollection",
  ])("allows %s in the default channel, where the catalog is created", (fieldName) => {
    expect(
      defaultChannelRefusal({
        apiType: "admin",
        operation: "Mutation",
        fieldName,
        storefront: null,
        duplicatedEntityName: null,
      })
    ).toBeUndefined();
  });

  it("allows duplicating a catalog entity in the default channel and refuses any other", () => {
    const duplicate = (duplicatedEntityName: string): string | undefined =>
      defaultChannelRefusal({
        apiType: "admin",
        operation: "Mutation",
        fieldName: "duplicateEntity",
        storefront: null,
        duplicatedEntityName,
      });

    expect(duplicate("Product")).toBeUndefined();
    expect(duplicate("Facet")).toBeUndefined();
    expect(duplicate("Collection")).toBeUndefined();
    expect(duplicate("Promotion")).toBe(DEFAULT_CHANNEL_CREATION_REFUSAL);
  });

  it("allows creating in a storefront channel", () => {
    expect(
      defaultChannelRefusal({
        apiType: "admin",
        operation: "Mutation",
        fieldName: "createPromotion",
        storefront: "eur",
        duplicatedEntityName: null,
      })
    ).toBeUndefined();
  });
});

describe("changesVariantPrices", () => {
  const stored = [
    { variantId: "7", currencyCode: "HUF", price: 15_000 },
    { variantId: "8", currencyCode: "HUF", price: 9000 },
  ];

  function input(value: unknown): VariantPriceInput {
    return UpdateVariantArgsSchema.parse({ input: value }).input;
  }

  it("lets a save through that carries the stored prices unchanged", () => {
    const unchanged = input({
      id: 7,
      sku: "kesz",
      price: 15_000,
      prices: [{ currencyCode: "HUF", price: 15_000 }],
    });

    expect(changesVariantPrices([unchanged], stored, "HUF")).toBe(false);
  });

  it("lets a save through that carries no price", () => {
    expect(changesVariantPrices([input({ id: "7", enabled: false })], stored, "HUF")).toBe(false);
  });

  it("sees a changed default-currency price", () => {
    expect(changesVariantPrices([input({ id: "7", price: 16_000 })], stored, "HUF")).toBe(true);
  });

  it("sees a changed, added or deleted currency price", () => {
    const changed = input({ id: "8", prices: [{ currencyCode: "HUF", price: 9500 }] });
    const added = input({ id: "8", prices: [{ currencyCode: "EUR", price: 2500 }] });
    const deleted = input({
      id: "8",
      prices: [{ currencyCode: "HUF", price: 9000, delete: true }],
    });

    expect(changesVariantPrices([changed], stored, "HUF")).toBe(true);
    expect(changesVariantPrices([added], stored, "HUF")).toBe(true);
    expect(changesVariantPrices([deleted], stored, "HUF")).toBe(true);
  });

  it("sees a change in any of several inputs", () => {
    const inputs = [input({ id: "7", price: 15_000 }), input({ id: "8", price: 1 })];

    expect(changesVariantPrices(inputs, stored, "HUF")).toBe(true);
  });
});

describe("changesStorefrontSettings", () => {
  const stored: StoredChannelSettings = {
    availableCurrencyCodes: ["HUF"],
    defaultCurrencyCode: "HUF",
    pricesIncludeTax: true,
    defaultTaxZoneId: "1",
    defaultShippingZoneId: "1",
    outOfStockThreshold: 0,
    trackInventory: true,
    customFields: { vatMode: "aam", configuratorProductionDays: 20 },
  };

  function input(value: Record<string, unknown>): ChannelSettingsInput {
    return UpdateChannelArgsSchema.parse({ input: { id: "1", ...value } }).input;
  }

  it("lets the dashboard's full form through when only the languages change", () => {
    const form = input({
      code: "__default_channel__",
      availableLanguageCodes: ["hu", "en", "sk"],
      defaultLanguageCode: "hu",
      availableCurrencyCodes: ["HUF"],
      defaultCurrencyCode: "HUF",
      pricesIncludeTax: true,
      defaultTaxZoneId: 1,
      defaultShippingZoneId: "1",
      outOfStockThreshold: 0,
      trackInventory: true,
      customFields: { vatMode: "aam", configuratorProductionDays: 20 },
    });

    expect(changesStorefrontSettings(form, stored)).toBe(false);
  });

  it.each([
    { pricesIncludeTax: false },
    { defaultCurrencyCode: "EUR" },
    { availableCurrencyCodes: ["HUF", "EUR"] },
    { defaultTaxZoneId: "2" },
    { trackInventory: false },
    { customFields: { vatMode: "normal" } },
    { customFields: { readyMadeProductionDays: 5 } },
  ])("sees a storefront setting change: %o", (change) => {
    expect(changesStorefrontSettings(input(change), stored)).toBe(true);
  });
});
