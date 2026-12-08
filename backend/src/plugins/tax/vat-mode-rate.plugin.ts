import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import {
  ChannelEvent,
  EventBus,
  Logger,
  PluginCommonModule,
  TaxCategoryService,
  TaxRate,
  TaxRateService,
  TransactionalConnection,
  VendurePlugin,
  Zone,
} from "@vendure/core";
import { standardTaxCategoryId } from "./standard-vat-rate";
import {
  channelVatMode,
  configuredZoneCountry,
  effectiveVatRateFor,
  STANDARD_VAT_RATE_BY_COUNTRY,
  vatRateAction,
  vatRateName,
} from "./vat-mode";

const LOGGER_CONTEXT = "VatModeRatePlugin";

/**
 * Keeps the channel's default tax zone Standard TaxRate at the VAT mode's
 * effective rate (0 while alanyi adómentes, the country's standard rate
 * otherwise), so Vendure's price surfaces — the shop API's priceWithTax, the
 * dashboard's net/VAT split and the order lines' own tax lines — follow the
 * owner's switch the moment it is saved.
 */
@Injectable()
export class VatModeRateService implements OnApplicationBootstrap {
  constructor(
    private eventBus: EventBus,
    private connection: TransactionalConnection,
    private taxCategoryService: TaxCategoryService,
    private taxRateService: TaxRateService
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.ofType(ChannelEvent).subscribe((event) => {
      void this.reconcile(event);
    });
  }

  private async reconcile(event: ChannelEvent): Promise<void> {
    if (event.type === "deleted") {
      return;
    }

    // The default channel is the admin superset (ADR 0025): its VAT mode
    // belongs to no storefront and must not move the shared HU zone's rate.
    if (event.entity.code === DEFAULT_CHANNEL_CODE) {
      return;
    }

    try {
      await this.reconcileDefaultZoneRate(event);
    } catch (error: unknown) {
      Logger.error(
        `The VAT rate of channel ${event.entity.code} could not follow its VAT mode: ` +
          (error instanceof Error ? error.message : String(error)),
        LOGGER_CONTEXT
      );
    }
  }

  private async reconcileDefaultZoneRate(event: ChannelEvent): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the zone relation is typed non-null but sits unset on a channel without one, which this guard handles
    if (!event.entity.defaultTaxZone) {
      Logger.warn(
        `Channel ${event.entity.code} has no defaultTaxZone — its VAT rate stays untouched`,
        LOGGER_CONTEXT
      );
      return;
    }

    const zoneId = event.entity.defaultTaxZone.id;
    const zone = await this.connection.getRepository(event.ctx, Zone).findOne({
      where: { id: zoneId },
      relations: { members: true },
    });

    if (zone === null) {
      Logger.warn(
        `Channel ${event.entity.code}'s defaultTaxZone ${String(zoneId)} is missing — its VAT rate stays untouched`,
        LOGGER_CONTEXT
      );
      return;
    }

    const country = configuredZoneCountry(
      zone.members.map((member) => member.code),
      STANDARD_VAT_RATE_BY_COUNTRY
    );

    if (country === undefined) {
      Logger.warn(
        `The zone ${zone.name} has no single configured VAT country — the VAT rate of channel ${event.entity.code} stays untouched`,
        LOGGER_CONTEXT
      );
      return;
    }

    const value = effectiveVatRateFor(channelVatMode(event.entity), country);
    const name = vatRateName(country, value);
    const categoryId = await standardTaxCategoryId(
      event.ctx,
      this.connection,
      this.taxCategoryService
    );
    const existing = await this.connection.getRepository(event.ctx, TaxRate).findOne({
      where: { zoneId, categoryId },
    });
    const action = vatRateAction(existing, { value, name });

    if (action.kind === "none") {
      return;
    }

    if (existing === null) {
      await this.taxRateService.create(event.ctx, {
        enabled: true,
        name: action.name,
        value: action.value,
        categoryId,
        zoneId,
      });
      Logger.info(
        `${action.name} TaxRate seeded for channel ${event.entity.code} (zone ${String(zoneId)})`,
        LOGGER_CONTEXT
      );
      return;
    }

    await this.taxRateService.update(event.ctx, {
      id: existing.id,
      value: action.value,
      name: action.name,
      enabled: true,
    });
    Logger.info(
      `${action.name} TaxRate now holds channel ${event.entity.code}'s VAT mode (zone ${String(zoneId)})`,
      LOGGER_CONTEXT
    );
  }
}

@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [VatModeRateService],
})
export class VatModeRatePlugin {}
