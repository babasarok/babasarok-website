import {
  selectionDetails,
  StoredProductDefinitionSchema,
} from "../../shared/product-definition/index";
import type { TransactionalConnection } from "@vendure/core";
import type { Order, OrderLine, RequestContext } from "@vendure/core";
import { In } from "typeorm";
import { productionDefaults, resolveProductionDays } from "../product/production-days";
import { nativeProductNames } from "../product/native-names";
import { ProductDefinition as ProductDefinitionEntity } from "../product/product.entity";
import { selectionLabels, selectionsOf } from "../product/line-labels";
import { loadVariantOptionDetails } from "./variant-option-details";
import type { NativeLineContent } from "./order-email-view";
import { definitionForChannel } from "../storefront/storefront-context";
import { loadOrderStorefrontChannel } from "../storefront/order-storefront-channel";

/** The line's variant id for the owner email's dashboard link, null when it no longer resolves. */
function readyMadeVariantId(line: OrderLine): string | null {
  const variant = line.productVariant;

  if (variant.deletedAt !== null || variant.product.deletedAt !== null) {
    return null;
  }

  return String(variant.id);
}

/**
 * Each order line's title and visible configuration from its `selections`
 * and the product's canonical definition as the order's storefront prices it,
 * aligned with `order.lines`. The
 * order's lines must have their product variant and product loaded.
 */
export async function loadNativeLineContent(
  connection: TransactionalConnection,
  ctx: RequestContext,
  order: Order
): Promise<NativeLineContent[]> {
  const productIds = order.lines.map((line) => Number(line.productVariant.productId));
  const names = await nativeProductNames(connection, ctx, productIds);
  const rows = await connection
    .getRepository(ctx, ProductDefinitionEntity)
    .find({ where: { nativeProductId: In(productIds) } });
  const definitions = new Map(rows.map((row) => [row.nativeProductId, row.definition]));
  const selections = order.lines.map((line) => selectionsOf(line.customFields.selections));
  const labels = await selectionLabels(connection, ctx, selections, ctx.languageCode);
  const variantIds = order.lines.map((line) => Number(line.productVariant.id));
  const optionDetails = await loadVariantOptionDetails(connection, ctx, variantIds);
  const channel = await loadOrderStorefrontChannel(connection, ctx, order.id);
  const defaults = productionDefaults(
    channel.customFields.configuratorProductionDays,
    channel.customFields.readyMadeProductionDays
  );

  return order.lines.map((line, index) => {
    const productId = Number(line.productVariant.productId);
    const stored = definitions.get(productId);
    const definition =
      stored === undefined
        ? undefined
        : definitionForChannel(StoredProductDefinitionSchema.parse(stored), channel);
    const title = names.get(productId) ?? line.productVariant.name;
    const productionDays = resolveProductionDays(
      line.productVariant.product.customFields.productionDays,
      definition !== undefined,
      defaults
    );

    if (definition === undefined || definition === null) {
      if (stored === undefined) {
        return {
          title,
          stocked: true,
          productionDays,
          details: optionDetails.get(String(line.productVariant.id)) ?? [],
          variantId: readyMadeVariantId(line),
        };
      }

      return {
        title,
        stocked: false,
        productionDays,
        details: optionDetails.get(String(line.productVariant.id)) ?? [],
      };
    }

    return {
      title,
      stocked: false,
      productionDays,
      details: selectionDetails({
        definition,
        selections: selections[index],
        lengthCm: line.customFields.lengthCm ?? null,
        labels,
        languageCode: ctx.languageCode,
      }),
    };
  });
}
