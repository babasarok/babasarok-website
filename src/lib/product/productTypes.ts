/**
 * Single source of truth for product `type` values (the product list's
 * classification dimension — see CONTEXT.md).
 *
 * Consumed by the Tina product collection (the `type` select options), the
 * Astro content schema (`z.enum`) and `data.ts` (runtime narrowing). Add a
 * new type here once and every consumer picks it up.
 */
import { defaultLocale, type Locale } from "@/lib/i18n";

type Labels = Readonly<Record<Locale, string>>;

export const PRODUCT_TYPES = [
  {
    value: "racsvedo",
    labels: { hu: "Rácsvédő", en: "Cot rail cover", sk: "Mantinel" } satisfies Labels,
  },
  { value: "takaro", labels: { hu: "Takaró", en: "Blanket", sk: "Deka" } satisfies Labels },
  {
    value: "lepedo",
    labels: { hu: "Lepedő / fektető", en: "Sheet", sk: "Plachta" } satisfies Labels,
  },
  { value: "parna", labels: { hu: "Párna", en: "Pillow", sk: "Vankúš" } satisfies Labels },
  {
    value: "babafeszek",
    labels: { hu: "Babafészek", en: "Baby nest", sk: "Hniezdo pre bábätko" } satisfies Labels,
  },
  {
    value: "zsak",
    labels: {
      hu: "Zsák és tároló",
      en: "Bag and storage",
      sk: "Vaky a úložné boxy",
    } satisfies Labels,
  },
  {
    value: "kiegeszito",
    labels: { hu: "Kiegészítő", en: "Accessories", sk: "Doplnky" } satisfies Labels,
  },
] as const;

export type ProductType = (typeof PRODUCT_TYPES)[number]["value"];

/** Just the values, as a non-empty tuple for `z.enum`. */
export const PRODUCT_TYPE_VALUES = PRODUCT_TYPES.map((t) => t.value) as [
  ProductType,
  ...ProductType[],
];

/** Human label for a product type value. */
export function productTypeLabel(type: ProductType, locale: Locale = defaultLocale): string {
  const entry = PRODUCT_TYPES.find((t) => t.value === type);
  if (!entry) {
    return type;
  }
  return entry.labels[locale];
}

export function isProductType(type: string): type is ProductType {
  return (PRODUCT_TYPE_VALUES as readonly string[]).includes(type);
}
