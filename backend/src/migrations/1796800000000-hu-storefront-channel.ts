import { MigrationInterface, QueryRunner } from "typeorm";

const CATALOG_MEMBERSHIPS = [
  ["product_channels_channel", "productId"],
  ["product_variant_channels_channel", "productVariantId"],
  ["product_option_channels_channel", "productOptionId"],
  ["product_option_group_channels_channel", "productOptionGroupId"],
  ["asset_channels_channel", "assetId"],
  ["facet_channels_channel", "facetId"],
  ["facet_value_channels_channel", "facetValueId"],
  ["collection_channels_channel", "collectionId"],
  ["stock_location_channels_channel", "stockLocationId"],
  ["payment_method_channels_channel", "paymentMethodId"],
  ["role_channels_channel", "roleId"],
  ["api_key_channels_channel", "apiKeyId"],
] as const;

const STOREFRONT_MEMBERSHIPS = [
  ["promotion_channels_channel", "promotionId"],
  ["shipping_method_channels_channel", "shippingMethodId"],
  ["order_channels_channel", "orderId"],
  ["customer_channels_channel", "customerId"],
] as const;

/**
 * ADR 0025: the HU storefront moves off Vendure's default channel onto its
 * own channel `hu`. The default channel stays the admin superset; everything
 * it holds for HU joins `hu` — the catalog, assets, facets, collections,
 * stock locations, payment methods, roles and API keys whole; promotions,
 * shipping methods, orders and customers only when they belong to no other
 * channel (the EUR ones stay EUR's) — with the HUF prices and search rows.
 * A fresh database has no default channel yet: every statement then finds
 * nothing, and ChannelSetupPlugin creates `hu` at boot. Re-runs are no-ops.
 */
export const HU_STOREFRONT_CHANNEL_STATEMENTS: readonly string[] = [
  `INSERT INTO channel (
     "code", "token", "description", "defaultLanguageCode", "availableLanguageCodes",
     "defaultCurrencyCode", "availableCurrencyCodes", "trackInventory", "outOfStockThreshold",
     "pricesIncludeTax", "sellerId", "defaultTaxZoneId", "defaultShippingZoneId",
     "customFieldsConfiguratorproductiondays", "customFieldsReadymadeproductiondays",
     "customFieldsVatmode", "customFieldsTransferbeneficiary", "customFieldsTransferaccountnumber",
     "customFieldsTransferiban", "customFieldsTransferswift"
   )
   SELECT 'hu', 'babasarok-hu', d."description", d."defaultLanguageCode", d."availableLanguageCodes",
     d."defaultCurrencyCode", d."availableCurrencyCodes", d."trackInventory", d."outOfStockThreshold",
     d."pricesIncludeTax", d."sellerId", d."defaultTaxZoneId", d."defaultShippingZoneId",
     d."customFieldsConfiguratorproductiondays", d."customFieldsReadymadeproductiondays",
     d."customFieldsVatmode", d."customFieldsTransferbeneficiary", d."customFieldsTransferaccountnumber",
     d."customFieldsTransferiban", d."customFieldsTransferswift"
   FROM channel d
   WHERE d."code" = '__default_channel__'
     AND NOT EXISTS (SELECT 1 FROM channel WHERE "code" = 'hu')`,

  `CREATE TEMP TABLE adr0025_channel ON COMMIT DROP AS
   SELECT d."id" AS default_id, h."id" AS hu_id
   FROM channel d, channel h
   WHERE d."code" = '__default_channel__' AND h."code" = 'hu'`,

  ...CATALOG_MEMBERSHIPS.map(
    ([table, column]) =>
      `INSERT INTO ${table} ("${column}", "channelId")
       SELECT j."${column}", c.hu_id
       FROM ${table} j, adr0025_channel c
       WHERE j."channelId" = c.default_id
       ON CONFLICT DO NOTHING`
  ),

  ...STOREFRONT_MEMBERSHIPS.map(
    ([table, column]) =>
      `INSERT INTO ${table} ("${column}", "channelId")
       SELECT j."${column}", c.hu_id
       FROM ${table} j, adr0025_channel c
       WHERE j."channelId" = c.default_id
         AND NOT EXISTS (
           SELECT 1 FROM ${table} o
           WHERE o."${column}" = j."${column}" AND o."channelId" <> c.default_id
             AND o."channelId" <> c.hu_id
         )
       ON CONFLICT DO NOTHING`
  ),

  `INSERT INTO product_variant_price ("currencyCode", "channelId", "price", "variantId")
   SELECT p."currencyCode", c.hu_id, p."price", p."variantId"
   FROM product_variant_price p, adr0025_channel c
   WHERE p."channelId" = c.default_id
     AND NOT EXISTS (
       SELECT 1 FROM product_variant_price h
       WHERE h."channelId" = c.hu_id AND h."variantId" = p."variantId"
         AND h."currencyCode" = p."currencyCode"
     )`,

  `INSERT INTO search_index_item (
     "languageCode", "enabled", "productName", "productVariantName", "description", "slug",
     "sku", "facetIds", "facetValueIds", "collectionIds", "collectionSlugs", "channelIds",
     "productPreview", "productPreviewFocalPoint", "productVariantPreview",
     "productVariantPreviewFocalPoint", "productVariantId", "channelId", "productId",
     "productAssetId", "productVariantAssetId", "price", "priceWithTax"
   )
   SELECT s."languageCode", s."enabled", s."productName", s."productVariantName",
     s."description", s."slug", s."sku", s."facetIds", s."facetValueIds", s."collectionIds",
     s."collectionSlugs", s."channelIds", s."productPreview", s."productPreviewFocalPoint",
     s."productVariantPreview", s."productVariantPreviewFocalPoint", s."productVariantId",
     c.hu_id, s."productId", s."productAssetId", s."productVariantAssetId", s."price",
     s."priceWithTax"
   FROM search_index_item s, adr0025_channel c
   WHERE s."channelId" = c.default_id
   ON CONFLICT DO NOTHING`,

  `UPDATE search_index_item s
   SET "channelIds" = s."channelIds" || ',' || c.hu_id
   FROM adr0025_channel c
   WHERE s."productVariantId" IN (
       SELECT "productVariantId" FROM product_variant_channels_channel WHERE "channelId" = c.hu_id
     )
     AND NOT (',' || s."channelIds" || ',') LIKE ('%,' || c.hu_id || ',%')`,
];

export class HuStorefrontChannel1796800000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of HU_STOREFRONT_CHANNEL_STATEMENTS) {
      await queryRunner.query(statement);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DO $$ BEGIN RAISE EXCEPTION 'ADR 0025: moving the HU storefront back onto the default channel is not reversible'; END $$;`
    );
  }
}
