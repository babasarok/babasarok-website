import { OnApplicationBootstrap } from "@nestjs/common";
import {
  Channel,
  ChannelService,
  Country,
  CountryService,
  CurrencyCode,
  Logger,
  PluginCommonModule,
  ProductVariantPrice,
  PromotionService,
  RequestContext,
  RequestContextService,
  ShippingMethodService,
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
import { standardTaxCategoryId } from "../tax/standard-vat-rate";
import { channelVatMode, effectiveVatRateFor, vatRateAction, vatRateName } from "../tax/vat-mode";

// Vendure refuses price calculations without channel default tax/shipping
// zones, and ships with none configured. Give the default channel an HU zone
// (idempotent; both roles point at the same zone until delivery lands).
const ZONE_NAME = "babasarok-default";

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
    // stored prices as net and would add tax on top once a TaxRate exists.
    // With pricesIncludeTax the tax portion is extracted and
    // totals stay equal to the stored prices. Must happen before real orders
    // carry native totals: OrderLine snapshots listPriceIncludesTax at
    // add-to-order, so flipping later would mix semantics across lines. The
    // zone's TaxRate (ensureTaxRates) holds the channel's effective VAT rate:
    // 0 while the shop is alanyi adómentes, the country standard under
    // `standard` — the VatModeRatePlugin keeps it in step afterwards
    // (plugins/tax).
    if (!channel.pricesIncludeTax) {
      await this.channelService.update(ctx, { id: channel.id, pricesIncludeTax: true });
    }

    await this.ensureForint(ctx, channel);
    await this.ensureZones(ctx, channel);
    await this.ensureTaxRates(ctx, channel);
    await seedDelivery(this.connection, this.shippingMethodService, this.promotionService, ctx);
  }

  private async ensureTaxRates(ctx: RequestContext, channel: Channel): Promise<void> {
    const countryCode = env.shopCountryCode;
    const value = effectiveVatRateFor(channelVatMode(channel), countryCode);
    const name = vatRateName(countryCode, value);

    // The zone is this plugin's own creation (ensureZones ran just before);
    // reading it by name sidesteps the channel relation's load state.
    const zone = await this.connection
      .getRepository(ctx, Zone)
      .findOne({ where: { name: ZONE_NAME } });

    if (zone === null) {
      Logger.warn(`No defaultTaxZone — not seeding ${name} TaxRate`, "ChannelSetupPlugin");
      return;
    }

    const zoneId = zone.id;
    const categoryId = await standardTaxCategoryId(ctx, this.connection, this.taxCategoryService);

    const existing = await this.connection
      .getRepository(ctx, TaxRate)
      .findOne({ where: { zoneId, categoryId } });
    const action = vatRateAction(existing, { value, name });

    if (action.kind === "none") {
      return;
    }

    if (existing === null) {
      await this.taxRateService.create(ctx, {
        enabled: true,
        name: action.name,
        value: action.value,
        categoryId,
        zoneId,
      });
      Logger.info(`${name} TaxRate seeded (zone ${String(zoneId)})`, "ChannelSetupPlugin");
      return;
    }

    // The plugin owns this rate; a stale value (e.g. from an earlier run
    // seeded at the wrong convention) is repaired, not left standing.
    Logger.warn(
      `${existing.name} TaxRate is ${String(existing.value)} — repairing to ${String(value)}`,
      "ChannelSetupPlugin"
    );
    await this.taxRateService.update(ctx, {
      id: existing.id,
      value: action.value,
      name: action.name,
      enabled: true,
    });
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
