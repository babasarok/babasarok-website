import { Logger, TaxRate, Zone } from "@vendure/core";
import type {
  RequestContext,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
} from "@vendure/core";
import { standardTaxCategoryId } from "../tax/standard-vat-rate";
import { standardVatRateForCountry } from "../tax/vat-mode";

export async function seedStandardTaxRateForZone(
  ctx: RequestContext,
  connection: TransactionalConnection,
  taxCategoryService: TaxCategoryService,
  taxRateService: TaxRateService,
  countryCode: string,
  zoneName: string
): Promise<void> {
  const standardRate = standardVatRateForCountry(countryCode);
  const taxRateName = `${countryCode} ÁFA ${standardRate}%`;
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

  if (existing !== null && existing.value === standardRate && existing.enabled) {
    return;
  }

  if (existing !== null) {
    Logger.warn(
      `${taxRateName} TaxRate is ${String(existing.value)} — repairing to ${String(standardRate)}`,
      "ChannelSetupPlugin"
    );
    await taxRateService.update(ctx, {
      id: existing.id,
      value: standardRate,
      enabled: true,
    });
    return;
  }

  await taxRateService.create(ctx, {
    enabled: true,
    name: taxRateName,
    value: standardRate,
    categoryId,
    zoneId: zone.id,
  });
  Logger.info(`${taxRateName} TaxRate seeded (zone ${String(zone.id)})`, "ChannelSetupPlugin");
}
