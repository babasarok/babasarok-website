import { Logger, TaxRate, Zone } from "@vendure/core";
import type {
  RequestContext,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
} from "@vendure/core";
import { standardTaxCategoryId } from "../tax/standard-vat-rate";
import { effectiveVatRateFor, vatRateName, type VatMode } from "../tax/vat-mode";

export async function seedStandardTaxRateForZone(
  ctx: RequestContext,
  connection: TransactionalConnection,
  taxCategoryService: TaxCategoryService,
  taxRateService: TaxRateService,
  countryCode: string,
  zoneName: string,
  mode: VatMode
): Promise<void> {
  const value = effectiveVatRateFor(mode, countryCode);
  const taxRateName = vatRateName(countryCode, value);
  const zone = await connection.getRepository(ctx, Zone).findOne({ where: { name: zoneName } });

  if (zone === null) {
    Logger.warn(
      `No zone named ${zoneName} — not seeding ${taxRateName} TaxRate`,
      "ChannelSetupPlugin"
    );
    return;
  }

  const categoryId = await standardTaxCategoryId(ctx, connection, taxCategoryService);
  const existing = await connection
    .getRepository(ctx, TaxRate)
    .findOne({ where: { zoneId: zone.id, categoryId } });

  if (existing !== null && existing.value === value && existing.enabled) {
    return;
  }

  if (existing !== null) {
    Logger.warn(
      `${taxRateName} TaxRate is ${String(existing.value)} — repairing to ${String(value)}`,
      "ChannelSetupPlugin"
    );
    await taxRateService.update(ctx, {
      id: existing.id,
      value,
      name: taxRateName,
      enabled: true,
    });
    return;
  }

  await taxRateService.create(ctx, {
    enabled: true,
    name: taxRateName,
    value,
    categoryId,
    zoneId: zone.id,
  });
  Logger.info(`${taxRateName} TaxRate seeded (zone ${String(zone.id)})`, "ChannelSetupPlugin");
}
