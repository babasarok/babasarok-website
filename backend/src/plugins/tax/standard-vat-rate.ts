import { ProductVariant, TaxCategory, Zone } from "@vendure/core";
import type { RequestContext, TaxCategoryService, TransactionalConnection } from "@vendure/core";
import type { ID } from "@vendure/common/lib/shared-types";
import {
  configuredZoneCountry,
  STANDARD_VAT_RATE_BY_COUNTRY,
  standardVatRateForCountry,
} from "./vat-mode";

const STANDARD_TAX_CATEGORY = "Standard Tax";

async function findStandardTaxCategoryId(
  ctx: RequestContext,
  connection: TransactionalConnection
): Promise<ID | undefined> {
  const used = await connection
    .getRepository(ctx, ProductVariant)
    .createQueryBuilder("variant")
    .select("variant.taxCategoryId", "categoryId")
    .where("variant.taxCategoryId IS NOT NULL")
    .limit(1)
    .getRawOne<{ categoryId: ID }>();

  if (used?.categoryId !== undefined) {
    return used.categoryId;
  }

  const byName = await connection
    .getRepository(ctx, TaxCategory)
    .findOne({ where: { name: STANDARD_TAX_CATEGORY } });

  return byName?.id;
}

export async function standardTaxCategoryId(
  ctx: RequestContext,
  connection: TransactionalConnection,
  taxCategoryService: TaxCategoryService
): Promise<ID> {
  const existingId = await findStandardTaxCategoryId(ctx, connection);

  if (existingId !== undefined) {
    return existingId;
  }

  const created = await taxCategoryService.create(ctx, { name: STANDARD_TAX_CATEGORY });
  return created.id;
}

export async function standardVatRateForChannelDefaultZone(
  ctx: RequestContext,
  connection: TransactionalConnection
): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the zone relation is typed non-null but sits unset on a broken database, which this error reports
  if (!ctx.channel.defaultTaxZone) {
    throw new Error(
      "The channel has no default tax zone; ChannelSetupPlugin must wire it before VAT lookup"
    );
  }

  const zoneId = ctx.channel.defaultTaxZone.id;
  const loaded = await connection.getRepository(ctx, Zone).findOne({
    where: { id: zoneId },
    relations: { members: true },
  });

  if (loaded === null) {
    throw new Error(`The channel's default tax zone ${String(zoneId)} is missing`);
  }

  const country = configuredZoneCountry(
    loaded.members.map((member) => member.code),
    STANDARD_VAT_RATE_BY_COUNTRY
  );

  if (country === undefined) {
    throw new Error(`The zone ${loaded.name} has no single configured VAT country`);
  }

  return standardVatRateForCountry(country);
}
