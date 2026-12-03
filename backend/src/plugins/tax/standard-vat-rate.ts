import { ProductVariant, TaxCategory } from "@vendure/core";
import type {
  RequestContext,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
} from "@vendure/core";
import type { ID } from "@vendure/common/lib/shared-types";

const STANDARD_TAX_CATEGORY = "Standard Tax";

export async function standardTaxCategoryId(
  ctx: RequestContext,
  connection: TransactionalConnection,
  taxCategoryService: TaxCategoryService
): Promise<ID> {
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

  if (byName !== null) {
    return byName.id;
  }

  const created = await taxCategoryService.create(ctx, { name: STANDARD_TAX_CATEGORY });
  return created.id;
}

export async function standardVatRateForChannelDefaultZone(
  ctx: RequestContext,
  connection: TransactionalConnection,
  taxCategoryService: TaxCategoryService,
  taxRateService: TaxRateService
): Promise<number> {
  const categoryId = await standardTaxCategoryId(ctx, connection, taxCategoryService);
  const taxRate = await taxRateService.getApplicableTaxRate(
    ctx,
    ctx.channel.defaultTaxZone,
    categoryId
  );

  return taxRate.value;
}
