import { OnApplicationBootstrap } from "@nestjs/common";
import {
  Channel,
  ChannelService,
  Country,
  CountryService,
  CurrencyCode,
  Logger,
  PaymentMethodService,
  PluginCommonModule,
  ProductVariantPrice,
  PromotionService,
  RequestContext,
  RequestContextService,
  ShippingMethodService,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
  VendurePlugin,
  Zone,
  ZoneService,
} from "@vendure/core";
import { env } from "../../env";
import { seedDelivery } from "./delivery-seed";
import type { ID } from "@vendure/common/lib/shared-types";
import { seedEurStorefront } from "./eur-storefront-seed";
import { seedChannelLanguages } from "./language-seed";
import { seedBankTransferPaymentMethod } from "./payment-method-seed";
import { seedStandardTaxRateForZone } from "./standard-tax-rate-seed";
import { channelVatMode } from "../tax/vat-mode";
import { seedHuStorefront } from "./hu-storefront-seed";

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
    private promotionService: PromotionService,
    private paymentMethodService: PaymentMethodService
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
    await seedChannelLanguages(ctx, channel, this.channelService);
    await this.ensureZones(ctx, channel);

    // The default channel is the admin superset (ADR 0025); the HU storefront
    // is its own channel, and the HU seeds run there.
    const configured = await this.connection.getRepository(ctx, Channel).findOneOrFail({
      where: { id: channel.id },
      relations: { defaultShippingZone: true, defaultTaxZone: true },
    });
    const huChannel = await seedHuStorefront(ctx, configured, this.connection, this.channelService);

    await seedChannelLanguages(ctx, huChannel, this.channelService);

    const huCtx = await this.requestContextService.create({
      apiType: "admin",
      channelOrToken: huChannel,
    });

    await seedStandardTaxRateForZone(
      huCtx,
      this.connection,
      this.taxCategoryService,
      this.taxRateService,
      env.shopCountryCode,
      ZONE_NAME,
      channelVatMode(huChannel)
    );
    await seedDelivery(this.connection, this.shippingMethodService, this.promotionService, huCtx);
    await seedBankTransferPaymentMethod(this.connection, this.paymentMethodService, huCtx);
    await seedEurStorefront(ctx, configured, {
      connection: this.connection,
      channelService: this.channelService,
      countryService: this.countryService,
      requestContextService: this.requestContextService,
      shippingMethodService: this.shippingMethodService,
      taxCategoryService: this.taxCategoryService,
      taxRateService: this.taxRateService,
      zoneService: this.zoneService,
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
