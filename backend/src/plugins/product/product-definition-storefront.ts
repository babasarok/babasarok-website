import { z } from "zod";
import {
  missingStorefrontPriceItems,
  missingStorefrontPrices,
  type StoredProductDefinition,
} from "../../shared/product-definition/index";

export const ConfiguratorStorefrontInputSchema = z.object({
  productId: z.coerce.number().int().positive(),
  storefrontCode: z.string(),
});

export type ConfiguratorStorefrontInput = z.output<typeof ConfiguratorStorefrontInputSchema>;

/**
 * The missing EUR amounts as one display list ("alapár; Szín (piros)"), shared
 * by the assign refusal, the assigned-definition update block and the
 * dashboard card's reason. Callers reach this only for a definition
 * `definitionForStorefront` refuses to project; the impossible complete case
 * fails loudly instead of silently naming nothing.
 */
export function requireMissingEurPriceList(stored: StoredProductDefinition): string {
  const missing = missingStorefrontPrices(stored, "eur");

  if (missing === null) {
    throw new Error(`A(z) "${stored.id}" definíció EUR árai egyszerre teljesek és hiányosak.`);
  }

  return missingStorefrontPriceItems(stored, missing).join("; ");
}
