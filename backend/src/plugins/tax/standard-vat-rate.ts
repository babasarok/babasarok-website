import { ProductVariant, TaxCategory } from "@vendure/core";
import type {
  RequestContext,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
} from "@vendure/core";
import type { ID } from "@vendure/common/lib/shared-types";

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
  connection: TransactionalConnection,
  taxRateService: TaxRateService
): Promise<number> {
  const categoryId = await findStandardTaxCategoryId(ctx, connection);

  if (categoryId === undefined) {
    throw new Error(
      "Standard tax category is missing; ChannelSetupPlugin must create it before VAT lookup"
    );
  }

  const taxRate = await taxRateService.getApplicableTaxRate(
    ctx,
    ctx.channel.defaultTaxZone,
    categoryId
  );

  return taxRate.value;
}
