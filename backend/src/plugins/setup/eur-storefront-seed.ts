import {
  Channel,
  Country,
  CurrencyCode,
  LanguageCode,
  Logger,
  PaymentMethod,
  ShippingMethod,
  StockLocation,
  Zone,
} from "@vendure/core";
import type {
  ChannelService,
  CountryService,
  RequestContext,
  RequestContextService,
  ShippingMethodService,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
  ZoneService,
} from "@vendure/core";
import type { ID } from "@vendure/common/lib/shared-types";
import { eurChannelTokenFromEnvironment } from "../../env";
import { STOREFRONTS } from "../../shared/storefront";
import { BARION_PAYMENT_METHOD_CODE } from "../barion/barion-shared";
import { GLS_HANDLER_CODE } from "../gls/gls-label-request";
import { seedStandardTaxRateForZone } from "./standard-tax-rate-seed";
import { seedShippingMethod } from "./delivery-seed";
import { DESTINATION_COUNTRY_SHIPPING_CHECKER_CODE } from "./destination-country-shipping-checker";
import { withSetupSeedLock } from "./seed-lock";

const EUR_ZONE_NAME = "babasarok-eur";

const COUNTRY_TRANSLATIONS = [
  { languageCode: LanguageCode.en, name: "Slovakia" },
  { languageCode: LanguageCode.hu, name: "Szlovákia" },
];

const LANGUAGE_CODE_BY_NAME = {
  en: LanguageCode.en,
  hu: LanguageCode.hu,
} satisfies Record<(typeof STOREFRONTS.eur.availableLanguageCodes)[number], LanguageCode>;

export interface EurStorefrontSeedServices {
  connection: TransactionalConnection;
  channelService: ChannelService;
  countryService: CountryService;
  requestContextService: RequestContextService;
  shippingMethodService: ShippingMethodService;
  taxCategoryService: TaxCategoryService;
  taxRateService: TaxRateService;
  zoneService: ZoneService;
}

export async function seedEurStorefront(
  defaultCtx: RequestContext,
  defaultChannel: Channel,
  services: EurStorefrontSeedServices
): Promise<void> {
  const channelToken = eurChannelTokenFromEnvironment();

  if (channelToken === undefined) {
    Logger.info(
      "EUR_CHANNEL_TOKEN is not set; the EUR storefront remains unprovisioned",
      "ChannelSetupPlugin"
    );
    return;
  }

  await withSetupSeedLock(services.connection, async () => {
    const country = await ensureSlovakia(defaultCtx, services.connection, services.countryService);
    const zone = await ensureEurZone(
      defaultCtx,
      services.connection,
      services.zoneService,
      country.id
    );

    await seedStandardTaxRateForZone(
      defaultCtx,
      services.connection,
      services.taxCategoryService,
      services.taxRateService,
      "SK",
      EUR_ZONE_NAME
    );

    const channel = await ensureEurChannel(
      defaultCtx,
      defaultChannel,
      zone,
      services.connection,
      services.channelService,
      channelToken
    );
    const eurCtx = await services.requestContextService.create({
      apiType: "admin",
      channelOrToken: channel,
    });

    await assignBarion(defaultCtx, services.connection, services.channelService, channel.id);
    await shareDefaultStockLocations(
      defaultCtx,
      services.connection,
      services.channelService,
      defaultChannel.id,
      channel.id
    );
    await seedEurShippingMethod(
      eurCtx,
      channel.id,
      defaultChannel.id,
      services.connection,
      services.channelService,
      services.shippingMethodService
    );
  });
}

async function ensureSlovakia(
  ctx: RequestContext,
  connection: TransactionalConnection,
  countryService: CountryService
): Promise<Country> {
  const existing = await connection.getRepository(ctx, Country).findOne({
    where: { code: "SK" },
    relations: { translations: true },
  });

  if (existing === null) {
    return countryService.create(ctx, {
      code: "SK",
      enabled: true,
      translations: COUNTRY_TRANSLATIONS,
    });
  }

  const translationsMatch = COUNTRY_TRANSLATIONS.every((expected) =>
    existing.translations.some(
      (translation) =>
        translation.languageCode === expected.languageCode && translation.name === expected.name
    )
  );

  if (existing.enabled && translationsMatch) {
    return existing;
  }

  return countryService.update(ctx, {
    id: existing.id,
    enabled: true,
    translations: COUNTRY_TRANSLATIONS,
  });
}

async function ensureEurZone(
  ctx: RequestContext,
  connection: TransactionalConnection,
  zoneService: ZoneService,
  countryId: ID
): Promise<Zone> {
  const existing = await connection.getRepository(ctx, Zone).findOne({
    where: { name: EUR_ZONE_NAME },
    relations: { members: true },
  });

  if (existing === null) {
    const created = await zoneService.create(ctx, { name: EUR_ZONE_NAME });
    return zoneService.addMembersToZone(ctx, { zoneId: created.id, memberIds: [countryId] });
  }

  const extraMemberIds = existing.members
    .filter((member) => member.id !== countryId)
    .map((member) => member.id);

  if (extraMemberIds.length > 0) {
    await zoneService.removeMembersFromZone(ctx, {
      zoneId: existing.id,
      memberIds: extraMemberIds,
    });
  }

  if (existing.members.some((member) => member.id === countryId)) {
    return existing;
  }

  return zoneService.addMembersToZone(ctx, { zoneId: existing.id, memberIds: [countryId] });
}

async function ensureEurChannel(
  ctx: RequestContext,
  defaultChannel: Channel,
  zone: Zone,
  connection: TransactionalConnection,
  channelService: ChannelService,
  channelToken: string
): Promise<Channel> {
  if (defaultChannel.sellerId === undefined) {
    throw new Error("The default channel has no seller; the EUR storefront cannot be provisioned");
  }

  const channelCode = STOREFRONTS.eur.channel.code;
  const languageCodes = STOREFRONTS.eur.availableLanguageCodes.map(
    (languageCode) => LANGUAGE_CODE_BY_NAME[languageCode]
  );
  const existing = await connection.getRepository(ctx, Channel).findOne({
    where: { code: channelCode },
    relations: { defaultShippingZone: true, defaultTaxZone: true },
  });

  if (existing === null) {
    const created = await channelService.create(ctx, {
      code: channelCode,
      token: channelToken,
      defaultLanguageCode: defaultChannel.defaultLanguageCode,
      availableLanguageCodes: languageCodes,
      pricesIncludeTax: false,
      defaultCurrencyCode: CurrencyCode.EUR,
      availableCurrencyCodes: [CurrencyCode.EUR],
      defaultTaxZoneId: zone.id,
      defaultShippingZoneId: zone.id,
      sellerId: defaultChannel.sellerId,
      customFields: { vatMode: "aam" },
    });

    if ("errorCode" in created) {
      throw new Error(created.message);
    }

    return created;
  }

  if (
    existing.token === channelToken &&
    existing.defaultLanguageCode === defaultChannel.defaultLanguageCode &&
    sameValues(existing.availableLanguageCodes, languageCodes) &&
    !existing.pricesIncludeTax &&
    existing.defaultCurrencyCode === CurrencyCode.EUR &&
    sameValues(existing.availableCurrencyCodes, [CurrencyCode.EUR]) &&
    existing.defaultTaxZone.id === zone.id &&
    existing.defaultShippingZone.id === zone.id &&
    existing.sellerId === defaultChannel.sellerId &&
    existing.customFields.vatMode === "aam"
  ) {
    return existing;
  }

  const updated = await channelService.update(ctx, {
    id: existing.id,
    token: channelToken,
    defaultLanguageCode: defaultChannel.defaultLanguageCode,
    availableLanguageCodes: languageCodes,
    pricesIncludeTax: false,
    defaultCurrencyCode: CurrencyCode.EUR,
    availableCurrencyCodes: [CurrencyCode.EUR],
    defaultTaxZoneId: zone.id,
    defaultShippingZoneId: zone.id,
    sellerId: defaultChannel.sellerId,
    customFields: { vatMode: "aam" },
  });

  if ("errorCode" in updated) {
    throw new Error(updated.message);
  }

  return updated;
}

async function assignBarion(
  ctx: RequestContext,
  connection: TransactionalConnection,
  channelService: ChannelService,
  eurChannelId: ID
): Promise<void> {
  const paymentMethod = await connection.getRepository(ctx, PaymentMethod).findOne({
    where: { code: BARION_PAYMENT_METHOD_CODE },
    relations: { channels: true },
  });

  if (paymentMethod === null) {
    return;
  }

  if (paymentMethod.channels.some((channel) => channel.id === eurChannelId)) {
    return;
  }

  await channelService.assignToChannels(ctx, PaymentMethod, paymentMethod.id, [eurChannelId]);
}

/**
 * ADR 0022 decision 7: a variant's stock is shared across storefronts. Vendure
 * 3.8's default MultiChannelStockLocationStrategy counts a StockLevel only in
 * channels holding its StockLocation, so a storefront channel without the
 * default channel's locations would sell every stock-tracked variant at
 * saleable stock 0 — the ready-made products could never be bought there.
 */
async function shareDefaultStockLocations(
  ctx: RequestContext,
  connection: TransactionalConnection,
  channelService: ChannelService,
  defaultChannelId: ID,
  eurChannelId: ID
): Promise<void> {
  const locations = await connection.getRepository(ctx, StockLocation).find({
    relations: { channels: true },
  });

  for (const location of locations) {
    const inDefault = location.channels.some((channel) => channel.id === defaultChannelId);

    if (!inDefault || location.channels.some((channel) => channel.id === eurChannelId)) {
      continue;
    }

    await channelService.assignToChannels(ctx, StockLocation, location.id, [eurChannelId]);
  }
}

async function seedEurShippingMethod(
  ctx: RequestContext,
  eurChannelId: ID,
  defaultChannelId: ID,
  connection: TransactionalConnection,
  channelService: ChannelService,
  shippingMethodService: ShippingMethodService
): Promise<void> {
  const methodCode = "gls-sk-home";

  await seedShippingMethod(connection, shippingMethodService, ctx, {
    code: methodCode,
    name: "GLS home delivery",
    rate: 0,
    requiresAddress: true,
    deposit: 0,
    fulfillmentHandler: GLS_HANDLER_CODE,
    checker: {
      code: DESTINATION_COUNTRY_SHIPPING_CHECKER_CODE,
      arguments: [
        { name: "countryCodes", value: JSON.stringify([...STOREFRONTS.eur.deliveryCountries]) },
      ],
    },
    translations: [
      { languageCode: LanguageCode.en, name: "GLS home delivery", description: "" },
      { languageCode: LanguageCode.hu, name: "GLS home delivery", description: "" },
    ],
  });

  const method = await connection.getRepository(ctx, ShippingMethod).findOne({
    where: { code: methodCode },
  });

  if (method !== null) {
    await channelService.removeFromChannels(ctx, ShippingMethod, method.id, [defaultChannelId]);
    await channelService.assignToChannels(ctx, ShippingMethod, method.id, [eurChannelId]);
  }
}

function sameValues<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
