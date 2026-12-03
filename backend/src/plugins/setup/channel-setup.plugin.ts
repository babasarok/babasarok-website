import { OnApplicationBootstrap } from "@nestjs/common";
import {
  Channel,
  ChannelService,
  Country,
  CountryService,
  CurrencyCode,
  Logger,
  PluginCommonModule,
  ProductVariant,
  ProductVariantPrice,
  PromotionService,
  RequestContext,
  RequestContextService,
  ShippingMethodService,
  TaxCategory,
  TaxCategoryService,
  TaxRate,
  TaxRateService,
  TransactionalConnection,
  VendurePlugin,
  Zone,
  ZoneService,
} from "@vendure/core";
import { env } from "../../env";
import { seedDelivery } from "./delivery-seed";
import type { ID } from "@vendure/common/lib/shared-types";

// Vendure refuses price calculations without channel default tax/shipping
// zones, and ships with none configured. Give the default channel an HU zone
// (idempotent; both roles point at the same zone until delivery lands).
const ZONE_NAME = "babasarok-default";
const STANDARD_TAX_CATEGORY = "Standard Tax";
const HU_VAT_RATE_NAME = "HU ÁFA 27%";
const HU_VAT = 27;

@VendurePlugin({ imports: [PluginCommonModule] })
export class ChannelSetupPlugin implements OnApplicationBootstrap {
  constructor(
    private connection: TransactionalConnection,
    private channelService: ChannelService,
    private countryService: CountryService,
    private taxCategoryService: TaxCategoryService,
    private taxRateService: TaxRateService,
    private zoneService: ZoneService,
    private requestContextService: RequestContextService,
    private shippingMethodService: ShippingMethodService,
    private promotionService: PromotionService
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const ctx = await this.requestContextService.create({ apiType: "admin" });
    const channel = await this.channelService.getDefaultChannel(ctx);

    // Prices are stored gross (consumer prices, ÁFA-inclusive) everywhere:
    // definitions, quotes, order lines. Vendure's default channel treats
    // stored prices as net and would add 27% on top once a TaxRate exists.
    // With pricesIncludeTax the tax portion is extracted (×100/127) and
    // totals stay equal to the stored prices. Must happen before real orders
    // carry native totals: OrderLine snapshots listPriceIncludesTax at
    // add-to-order, so flipping later would mix semantics across lines. The
    // 27% HU TaxRate (ensureTaxRates) applies only under the channel's
    // `standard` VAT mode — the shop is alanyi adómentes (plugins/tax).
    if (!channel.pricesIncludeTax) {
      await this.channelService.update(ctx, { id: channel.id, pricesIncludeTax: true });
    }

    await this.ensureForint(ctx, channel);
    await this.ensureZones(ctx, channel);
    await this.ensureTaxRates(ctx);
    await seedDelivery(this.connection, this.shippingMethodService, this.promotionService, ctx);
  }

  private async ensureTaxRates(ctx: RequestContext): Promise<void> {
    // The zone is this plugin's own creation (ensureZones ran just before);
    // reading it by name sidesteps the channel relation's load state.
    const zone = await this.connection
      .getRepository(ctx, Zone)
      .findOne({ where: { name: ZONE_NAME } });

    if (zone === null) {
      Logger.warn("No defaultTaxZone — not seeding the HU ÁFA TaxRate", "ChannelSetupPlugin");
      return;
    }

    const zoneId = zone.id;
    const categoryId = await this.standardTaxCategoryId(ctx);

    const existing = await this.connection
      .getRepository(ctx, TaxRate)
      .findOne({ where: { zoneId, categoryId } });

    if (existing !== null && existing.value === HU_VAT && existing.enabled) {
      return;
    }

    if (existing !== null) {
      // The plugin owns this rate; a stale value (e.g. from an earlier run
      // seeded at the wrong convention) is repaired, not left standing.
      Logger.warn(
        `HU ÁFA TaxRate is ${String(existing.value)} — repairing to ${String(HU_VAT)}`,
        "ChannelSetupPlugin"
      );
      await this.taxRateService.update(ctx, { id: existing.id, value: HU_VAT, enabled: true });
      return;
    }

    await this.taxRateService.create(ctx, {
      enabled: true,
      name: HU_VAT_RATE_NAME,
      value: HU_VAT,
      categoryId,
      zoneId,
    });
    Logger.info(`HU ÁFA 27% TaxRate seeded (zone ${String(zoneId)})`, "ChannelSetupPlugin");
  }

  /**
   * The category the catalog's variants already carry; created (and left for
   * the import to assign) when the database holds none yet.
   */
  private async standardTaxCategoryId(ctx: RequestContext): Promise<ID> {
    const used = await this.connection
      .getRepository(ctx, ProductVariant)
      .createQueryBuilder("variant")
      .select("variant.taxCategoryId", "categoryId")
      .where("variant.taxCategoryId IS NOT NULL")
      .limit(1)
      .getRawOne<{ categoryId: ID }>();

    if (used?.categoryId !== undefined) {
      return used.categoryId;
    }

    const byName = await this.connection
      .getRepository(ctx, TaxCategory)
      .findOne({ where: { name: STANDARD_TAX_CATEGORY } });

    if (byName !== null) {
      return byName.id;
    }

    const created = await this.taxCategoryService.create(ctx, { name: STANDARD_TAX_CATEGORY });
    return created.id;
  }

  private async ensureZones(ctx: RequestContext, channel: Channel): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the zone relations are typed non-null but sit unset on a fresh database, which is exactly what this guard handles
    if (channel.defaultTaxZone && channel.defaultShippingZone) {
      return;
    }

    let country = await this.connection
      .getRepository(ctx, Country)
      .findOne({ where: { code: env.shopCountryCode } });
    if (!country) {
      country = await this.countryService.create(ctx, {
        code: env.shopCountryCode,
        enabled: true,
        translations: [{ languageCode: ctx.languageCode, name: env.shopCountryName }],
      });
    }
    const zone = await this.getOrCreateZone(ctx, country.id);
    await this.channelService.update(ctx, {
      id: channel.id,
      defaultTaxZoneId: zone.id,
      defaultShippingZoneId: zone.id,
    });
  }

  private async ensureForint(ctx: RequestContext, channel: Channel): Promise<void> {
    if (channel.defaultCurrencyCode === CurrencyCode.HUF) {
      return;
    }

    // Existing prices are rows in the old currency; switching would orphan them.
    const priced = await this.connection.getRepository(ctx, ProductVariantPrice).count();

    if (priced > 0) {
      Logger.warn(
        `Default channel currency is ${channel.defaultCurrencyCode}, not HUF, and variant prices exist — not switching`,
        "ChannelSetupPlugin"
      );
      return;
    }

    await this.channelService.update(ctx, {
      id: channel.id,
      defaultCurrencyCode: CurrencyCode.HUF,
      availableCurrencyCodes: [CurrencyCode.HUF],
    });
  }

  private async getOrCreateZone(ctx: RequestContext, countryId: ID): Promise<Zone> {
    const zone = await this.connection
      .getRepository(ctx, Zone)
      .findOne({ where: { name: ZONE_NAME }, relations: { members: true } });
    if (!zone) {
      const created = await this.zoneService.create(ctx, { name: ZONE_NAME });
      return this.zoneService.addMembersToZone(ctx, { zoneId: created.id, memberIds: [countryId] });
    }
    if (zone.members.some((member) => member.id === countryId)) {
      return zone;
    }
    return this.zoneService.addMembersToZone(ctx, { zoneId: zone.id, memberIds: [countryId] });
  }
}
