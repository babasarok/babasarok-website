import type { TaxLine } from "@vendure/common/lib/generated-types";
import type { CalculateTaxLinesArgs, TaxLineCalculationStrategy } from "@vendure/core";
import { orderVatMode } from "./vat-mode";

/**
 * Vendure's default (one TaxLine from the zone's TaxRate), suppressed while
 * the order's VAT mode is AAM: an alanyi adómentes sale carries no VAT, so
 * the line's net equals its gross on every surface.
 */
export class VatModeTaxLineCalculationStrategy implements TaxLineCalculationStrategy {
  calculate({ ctx, order, orderLine, applicableTaxRate }: CalculateTaxLinesArgs): TaxLine[] {
    if (orderVatMode(order, ctx.channel) === "aam") {
      return [];
    }

    return [applicableTaxRate.apply(orderLine.proratedUnitPrice)];
  }
}
