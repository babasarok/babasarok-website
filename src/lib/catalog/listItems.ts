import { localizedPath, type Locale } from "@/lib/i18n";
import { isProductType } from "@/lib/product/productTypes";
import type { ListProduct } from "@/lib/product-list/query";
import { imageSrcSet, imageUrl, type SlimImage, type VendureAsset } from "@/lib/vendure/imageUrl";
import {
  byPopularity,
  type CatalogProduct,
  type CatalogProductGroup,
  type CatalogPromotion,
} from "./mappers";
import { productSaleBadge } from "./promotions";
import { totalStock } from "./readyMade";

export interface ProductListItem extends Omit<ListProduct, "date"> {
  date?: string | undefined;
  href: string;
  category?: string | undefined;
  image?: SlimImage | undefined;
  /** Real stock of a ready-made product across its variants; absent for a configurator product. */
  stock?: number | undefined;
  saleBadge?: string | undefined;
}

export interface ProductListData {
  items: ProductListItem[];
  sets: Array<{ id: string; title: string }>;
  popularOrder: string[];
}

const CARD_SIZES = "(min-width: 1024px) 300px, 250px";

export function cardImage(asset: VendureAsset, assetBase: string): SlimImage {
  return {
    src: imageUrl(asset.source, "card-lg", assetBase, asset.focalPoint),
    srcSet: {
      attribute: imageSrcSet(asset.source, ["card-sm", "card-lg"], assetBase, asset.focalPoint),
    },
    attributes: { width: 300, height: 300, sizes: CARD_SIZES, loading: "lazy", decoding: "async" },
  };
}

export function listedByPopularity(products: readonly CatalogProduct[]): CatalogProduct[] {
  // Disabled products never reach this point: the shop API's products query
  // hard-filters `enabled: true` (Vendure's guard filter).
  return byPopularity(products);
}

export function toProductListData(
  products: readonly CatalogProduct[],
  groups: readonly CatalogProductGroup[],
  assetBase: string,
  locale: Locale,
  promotions: readonly CatalogPromotion[] = [],
  currencyCode?: string
): ProductListData {
  const sets = groups.filter((group) => group.kind === "set");
  const items = listedByPopularity(products).map((product): ProductListItem => {
    // Ready-made products are never set members: their id never matches a
    // group's definition ids.
    const id =
      product.ordering.kind === "configurator" ? product.ordering.definition.id : product.id;
    const typeCode = product.type?.code;

    const [readyMade, stock] =
      product.ordering.kind === "ready-made"
        ? [true, totalStock(product.ordering)]
        : [false, undefined];
    const sale = productSaleBadge(product, promotions, currencyCode, locale);

    return {
      id,
      title: product.name,
      shortDescription: product.shortDescription,
      type: typeCode !== undefined && isProductType(typeCode) ? typeCode : undefined,
      date: product.date ?? undefined,
      sets: sets.filter((set) => set.productIds.includes(id)).map((set) => set.id),
      href: localizedPath(`/product/${product.slug}/`, locale),
      category: product.tagline ?? undefined,
      image: product.thumbnail ? cardImage(product.thumbnail, assetBase) : undefined,
      readyMade: readyMade || undefined,
      onSale: sale === null ? undefined : true,
      stock: stock ?? undefined,
      saleBadge: sale?.text,
    };
  });

  return {
    items,
    sets: sets.map((set) => ({ id: set.id, title: set.label })),
    popularOrder: items.map((item) => item.id),
  };
}
