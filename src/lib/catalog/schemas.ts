import { z } from "zod";
import { ProductDefinitionSchema } from "@babasarok/product-definition";
import { CatalogOptionGroupSchema, CatalogVariantSchema } from "./variantOptions";

const AssetSchema = z.object({
  source: z.string(),
  focalPoint: z.object({ x: z.number(), y: z.number() }).nullable(),
});

const ProductRowSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  customFields: z.object({
    shortDescription: z.string().nullable(),
    tagline: z.string().nullable(),
    date: z.string().nullable(),
    popularityRank: z.number().int().nullable(),
  }),
  featuredAsset: AssetSchema.nullable(),
  facetValues: z.array(
    z.object({
      id: z.string().optional(),
      code: z.string(),
      name: z.string(),
      facet: z.object({ code: z.string() }),
    })
  ),
  variants: z.array(CatalogVariantSchema),
  optionGroups: z.array(CatalogOptionGroupSchema),
  productDefinition: ProductDefinitionSchema.nullable(),
});

export const ProductsResponseSchema = z.object({
  products: z.object({ totalItems: z.number().int(), items: z.array(ProductRowSchema) }),
});

export const ProductResponseSchema = z.object({
  product: ProductRowSchema.extend({
    productionTimeDays: z.number().int(),
    description: z.string(),
    assets: z.array(
      z.object({
        source: z.string(),
        focalPoint: z.object({ x: z.number(), y: z.number() }).nullable(),
        customFields: z.object({ galleryDescription: z.string().nullable() }).nullable(),
      })
    ),
  }).nullable(),
});

const MaterialRowSchema = z.object({
  slug: z.string(),
  label: z.string(),
  subtitle: z.string(),
  description: z.string(),
  thumbnail: AssetSchema.nullable(),
  colors: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      hex: z.string().nullable(),
      asset: AssetSchema.nullable(),
    })
  ),
});

export const MaterialsResponseSchema = z.object({ materials: z.array(MaterialRowSchema) });

export const MaterialResponseSchema = z.object({ material: MaterialRowSchema.nullable() });

export const ThreadColorsResponseSchema = z.object({
  threadColors: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      hex: z.string().nullable(),
      swatch: AssetSchema.nullable(),
    })
  ),
});

export const ProductGroupsResponseSchema = z.object({
  productGroups: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["set", "related"]),
      label: z.string(),
      discount: z.number().int().nullable(),
      productIds: z.array(z.string()),
    })
  ),
});

const CatalogPromotionConditionSchema = z.object({
  kind: z.enum(["minimumOrderAmount", "containsProducts", "hasFacetValues", "buyXGetY"]),
  amount: z.number().int().nullable(),
  taxInclusive: z.boolean().nullable(),
  minimum: z.number().int().nullable(),
  variantIds: z.array(z.string()),
  facetValueIds: z.array(z.string()),
  amountX: z.number().int().nullable(),
  variantIdsX: z.array(z.string()),
  amountY: z.number().int().nullable(),
  variantIdsY: z.array(z.string()),
});

export const CatalogPromotionsResponseSchema = z.object({
  catalogPromotions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.enum(["percentage", "fixed", "freeShipping", "buyXGetY"]),
      scope: z.enum(["item", "order", "shipping"]),
      value: z.number(),
      variantIds: z.array(z.string()),
      facetValueIds: z.array(z.string()),
      conditions: z.array(CatalogPromotionConditionSchema),
    })
  ),
});

export const CatalogResponseSchema = z.object({
  ...ProductsResponseSchema.shape,
  ...MaterialsResponseSchema.shape,
  ...ThreadColorsResponseSchema.shape,
  ...ProductGroupsResponseSchema.shape,
  catalogPromotions: CatalogPromotionsResponseSchema.shape.catalogPromotions.default([]),
});
