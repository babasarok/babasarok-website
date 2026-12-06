import { ProductDefinitionSchema } from "@babasarok/product-definition";
import { describe, expect, it } from "vitest";
import { toProductListData } from "./listItems";
import { toProduct, type CatalogProduct } from "./mappers";
import productGroups from "./__fixtures__/product-groups.json";
import products from "./__fixtures__/products.json";
import { ProductGroupsResponseSchema, ProductsResponseSchema } from "./schemas";

const BASE = "https://api.example/assets/";
const fixtureProducts = ProductsResponseSchema.parse(products).products.items.flatMap(
  (row) => toProduct(row) ?? []
);
const baseProduct = fixtureProducts.at(0);

function product(overrides: Partial<CatalogProduct> & { slug: string }): CatalogProduct {
  if (baseProduct === undefined || baseProduct.ordering.kind !== "configurator") {
    throw new Error("fixture has no configurator product");
  }

  return {
    ...baseProduct,
    id: overrides.slug,
    name: overrides.slug,
    tagline: null,
    shortDescription: null,
    date: null,
    popularityRank: null,
    thumbnail: null,
    type: null,
    ordering: {
      kind: "configurator",
      definition: ProductDefinitionSchema.parse({
        ...baseProduct.ordering.definition,
        id: overrides.slug,
      }),
    },
    ...overrides,
  };
}

describe("toProductListData", () => {
  it("computes set membership through definition ids and lists only sets as options", () => {
    const groups = ProductGroupsResponseSchema.parse(productGroups).productGroups;
    const { items, sets } = toProductListData(fixtureProducts, groups, BASE, "hu");

    expect(sets).toEqual([{ id: "ovis-szett", title: "Ovis szett" }]);
    expect(Object.fromEntries(items.map((item) => [item.id, item.sets]))).toEqual({
      "babatakaro-szett": [],
      "kismama-parna": [],
      tornazsak: ["ovis-szett"],
    });
  });

  it("orders by popularity rank and exposes that order", () => {
    const { items, popularOrder } = toProductListData(
      [
        product({ slug: "plain" }),
        product({ slug: "second", popularityRank: 2 }),
        product({ slug: "first", popularityRank: 1 }),
      ],
      [],
      BASE,
      "hu"
    );

    expect(items.map((item) => item.href)).toEqual([
      "/hu/product/first/",
      "/hu/product/second/",
      "/hu/product/plain/",
    ]);
    expect(
      toProductListData([product({ slug: "first" })], [], BASE, "en").items.map(
        (item) => item.href
      )[0]
    ).toMatch(/^\/product\//);
    expect(popularOrder).toEqual(["first", "second", "plain"]);
  });

  it("keeps products without a known type, leaving type undefined", () => {
    const { items } = toProductListData(
      [
        product({ slug: "typed", type: { code: "takaro", name: "Takaró" } }),
        product({ slug: "unknown", type: { code: "mystery", name: "?" } }),
        product({ slug: "none" }),
      ],
      [],
      BASE,
      "hu"
    );

    expect(items.map((item) => item.type)).toEqual(["takaro", undefined, undefined]);
  });

  it("marks a ready-made product with its stock and leaves a configurator product unmarked", () => {
    const readyMade = product({
      slug: "kesz-kanal",
      ordering: {
        kind: "ready-made",
        currencyCode: "HUF",
        optionGroups: [],
        variants: [
          { id: "71", priceWithTax: 6500, saleableStock: 1, soldOut: false, optionIds: [] },
        ],
      },
    });
    const { items } = toProductListData(
      [product({ slug: "konfiguralo" }), readyMade],
      [],
      BASE,
      "hu"
    );

    expect(items[0]).toMatchObject({ readyMade: undefined, stock: undefined });
    expect(items[1]).toMatchObject({ readyMade: true, stock: 1 });
  });

  it("maps tagline to the category line and builds the card image", () => {
    const { items } = toProductListData(
      [
        product({
          slug: "a",
          tagline: "Alcím",
          thumbnail: { source: "source/ab/a.jpg", focalPoint: null },
        }),
      ],
      [],
      BASE,
      "hu"
    );

    expect(items[0]?.category).toBe("Alcím");
    expect(items[0]?.image?.src).toContain("preset=card-lg");
    expect(items[0]?.image?.srcSet.attribute).toContain("300w");
  });
});
