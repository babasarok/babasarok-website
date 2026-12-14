import { z } from "zod";
import { ChoiceFieldSchema, ChoiceOptionSchema } from "./field-kinds/choice";
import { EmbroideryFieldSchema } from "./field-kinds/embroidery";
import { InputFieldSchema } from "./field-kinds/input";
import { MaterialFieldSchema } from "./field-kinds/material";
import { ToggleFieldSchema } from "./field-kinds/toggle";
import { MaterialIdSchema } from "./material";
import { StorefrontMoneySchema } from "./model";
import type { StorefrontMoney } from "./model";
import { ProductDefinitionSchema, ProductPricingSchema } from "./product";
import type { ProductDefinition, ProductField, ProductPricingInput } from "./product";

const StoredChoiceFieldSchema = ChoiceFieldSchema.extend({
  options: z.array(ChoiceOptionSchema.extend({ price: StorefrontMoneySchema })).min(1),
});

const StoredInputFieldSchema = InputFieldSchema.extend({ price: StorefrontMoneySchema });

const StoredToggleFieldSchema = ToggleFieldSchema.extend({ price: StorefrontMoneySchema });

const StoredMaterialFieldSchema = MaterialFieldSchema.extend({
  options: z
    .array(
      z.strictObject({
        materialId: MaterialIdSchema,
        price: StorefrontMoneySchema,
      })
    )
    .min(1),
});

const StoredEmbroideryFieldSchema = EmbroideryFieldSchema.extend({
  pricing: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("flat"), price: StorefrontMoneySchema }),
    z.strictObject({ kind: z.literal("per-word"), pricePerWord: StorefrontMoneySchema }),
  ]),
});

export const StoredProductFieldSchema = z.discriminatedUnion("kind", [
  StoredChoiceFieldSchema,
  StoredInputFieldSchema,
  StoredToggleFieldSchema,
  StoredMaterialFieldSchema,
  StoredEmbroideryFieldSchema,
]);

export type StoredProductField = z.output<typeof StoredProductFieldSchema>;
export type StoredProductDefinition = z.output<typeof StoredProductDefinitionShapeSchema>;

/** The stored field with plain (unbranded) strings — what text inputs and
 * freshly built editor state carry, as `ProductDefinitionInput` is for the
 * flat shape. */
export type StoredFieldInput = z.input<typeof StoredProductFieldSchema>;

/** The stored definition in its input shape — the editor's state type. */
export type StoredDefinitionInput = z.input<typeof StoredProductDefinitionShapeSchema>;

function storedMoney(amount: number): StorefrontMoney {
  return { hu: amount };
}

function storeField(field: ProductField): StoredProductField {
  if (field.kind === "choice") {
    return {
      ...field,
      options: field.options.map((option) => ({ ...option, price: storedMoney(option.price) })),
    };
  }

  if (field.kind === "input" || field.kind === "toggle") {
    return { ...field, price: storedMoney(field.price) };
  }

  if (field.kind === "material") {
    return {
      ...field,
      options: field.options.map((option) => ({ ...option, price: storedMoney(option.price) })),
    };
  }

  if (field.pricing.kind === "flat") {
    return { ...field, pricing: { kind: "flat", price: storedMoney(field.pricing.price) } };
  }

  return {
    ...field,
    pricing: { kind: "per-word", pricePerWord: storedMoney(field.pricing.pricePerWord) },
  };
}

export function storeProductDefinition(definition: ProductDefinition): StoredProductDefinition {
  return {
    ...definition,
    basePrice: storedMoney(definition.basePrice),
    fields: definition.fields.map(storeField),
  };
}

/** The stored shape alone (every amount carries at least the HU storefront) —
 * the editor state's schema; the union below also accepts the flat shape for
 * write compatibility. */
export const StoredProductDefinitionShapeSchema = z.strictObject({
  id: ProductDefinitionSchema.shape.id,
  revision: ProductDefinitionSchema.shape.revision,
  basePrice: StorefrontMoneySchema,
  pricing: ProductPricingSchema,
  fields: z.array(StoredProductFieldSchema),
  forbiddenMaterialCombinations: ProductDefinitionSchema.shape.forbiddenMaterialCombinations,
});
export const StoredProductDefinitionInputSchema = z.union([
  ProductDefinitionSchema,
  StoredProductDefinitionShapeSchema,
]);
export type StoredProductDefinitionInput = z.input<typeof StoredProductDefinitionInputSchema>;

export const StoredProductDefinitionSchema = z.union([
  StoredProductDefinitionShapeSchema,
  ProductDefinitionSchema.transform(storeProductDefinition),
]);

function keepEurPrice(
  next: StorefrontMoney,
  previous: StorefrontMoney | undefined
): StorefrontMoney {
  if (previous?.eur === undefined) {
    return next;
  }

  return { ...next, eur: previous.eur };
}

function preserveFieldEurPrice(
  next: StoredProductField,
  previous: StoredProductField | undefined
): StoredProductField {
  if (next.kind !== previous?.kind) {
    return next;
  }

  if (next.kind === "choice" && previous.kind === "choice") {
    const previousOptions = new Map(previous.options.map((option) => [option.id, option]));

    return {
      ...next,
      options: next.options.map((option) => ({
        ...option,
        price: keepEurPrice(option.price, previousOptions.get(option.id)?.price),
      })),
    };
  }

  if (next.kind === "material" && previous.kind === "material") {
    const previousOptions = new Map(previous.options.map((option) => [option.materialId, option]));

    return {
      ...next,
      options: next.options.map((option) => ({
        ...option,
        price: keepEurPrice(option.price, previousOptions.get(option.materialId)?.price),
      })),
    };
  }

  if ((next.kind === "input" || next.kind === "toggle") && previous.kind === next.kind) {
    return { ...next, price: keepEurPrice(next.price, previous.price) };
  }

  if (next.kind === "embroidery" && previous.kind === "embroidery") {
    if (next.pricing.kind !== previous.pricing.kind) {
      return next;
    }

    if (next.pricing.kind === "flat" && previous.pricing.kind === "flat") {
      return {
        ...next,
        pricing: { kind: "flat", price: keepEurPrice(next.pricing.price, previous.pricing.price) },
      };
    }

    if (next.pricing.kind === "per-word" && previous.pricing.kind === "per-word") {
      return {
        ...next,
        pricing: {
          kind: "per-word",
          pricePerWord: keepEurPrice(next.pricing.pricePerWord, previous.pricing.pricePerWord),
        },
      };
    }
  }

  return next;
}

export function preserveEurPricesFromHuEdit(
  previous: StoredProductDefinition,
  nextHu: ProductDefinition
): StoredProductDefinition {
  const next = storeProductDefinition(nextHu);
  const previousFields = new Map(previous.fields.map((field) => [field.id, field]));

  return {
    ...next,
    basePrice: keepEurPrice(next.basePrice, previous.basePrice),
    fields: next.fields.map((field) => preserveFieldEurPrice(field, previousFields.get(field.id))),
  };
}

/** The choice field whose custom value is the buyer-entered length, when the
 * definition prices per metre. Its options' prices never reach a buyer price
 * (the line valuation skips the source field — it scales, it does not price),
 * so they are not amounts and never make a storefront incomplete. */
export function lengthPricingSourceFieldId(definition: {
  pricing: ProductPricingInput;
}): string | undefined {
  return definition.pricing.kind === "length" ? definition.pricing.sourceFieldId : undefined;
}

/** Whether at least one amount carries the storefront. Also accepts the
 * editor's input shape (plain strings) so the live draft drives the same
 * verdict the saved definition gets. */
export function hasAnyStorefrontPrice(
  definition: StoredDefinitionInput,
  storefront: "eur"
): boolean {
  if (definition.basePrice[storefront] !== undefined) {
    return true;
  }

  const sourceFieldId = lengthPricingSourceFieldId(definition);

  for (const field of definition.fields) {
    if (field.kind === "choice") {
      if (
        field.id !== sourceFieldId &&
        field.options.some((option) => option.price[storefront] !== undefined)
      ) {
        return true;
      }

      continue;
    }

    if (field.kind === "material") {
      if (field.options.some((option) => option.price[storefront] !== undefined)) {
        return true;
      }

      continue;
    }

    if (field.kind === "input" || field.kind === "toggle") {
      if (field.id !== sourceFieldId && field.price[storefront] !== undefined) {
        return true;
      }

      continue;
    }

    if (field.pricing.kind === "flat" && field.pricing.price[storefront] !== undefined) {
      return true;
    }

    if (field.pricing.kind === "per-word" && field.pricing.pricePerWord[storefront] !== undefined) {
      return true;
    }
  }

  return false;
}
