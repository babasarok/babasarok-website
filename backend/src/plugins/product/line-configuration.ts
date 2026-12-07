import {
  selectionDetails,
  StoredProductDefinitionSchema,
} from "../../shared/product-definition/index";
import type { LanguageCode, OrderLine, RequestContext } from "@vendure/core";
import type { TransactionalConnection } from "@vendure/core";
import { definitionForRequestContext } from "../storefront/storefront-context";
import { selectionLabels, selectionsOf } from "./line-labels";
import { ProductDefinition as ProductDefinitionEntity } from "./product.entity";

/**
 * The line's visible configuration as "label: value" lines (indented by
 * visibility depth) in the given language; null for a product without a
 * definition in the request's storefront. The line's product variant must
 * be loaded.
 */
export async function lineConfigurationText(
  connection: TransactionalConnection,
  ctx: RequestContext,
  line: OrderLine,
  languageCode: LanguageCode
): Promise<string | null> {
  const rows = await connection
    .getRepository(ctx, ProductDefinitionEntity)
    .find({ where: { nativeProductId: Number(line.productVariant.productId) } });
  const stored = rows.at(0)?.definition;

  if (stored === undefined) {
    return null;
  }

  const definition = definitionForRequestContext(StoredProductDefinitionSchema.parse(stored), ctx);

  if (definition === null) {
    return null;
  }

  const selections = selectionsOf(line.customFields.selections);
  const labels = await selectionLabels(connection, ctx, [selections], languageCode);

  return selectionDetails({
    definition,
    selections,
    lengthCm: line.customFields.lengthCm ?? null,
    labels,
    languageCode,
  })
    .map((detail) => `${"  ".repeat(detail.depth)}${detail.label}: ${detail.value}`)
    .join("\n");
}
