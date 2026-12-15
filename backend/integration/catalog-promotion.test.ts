/**
 * Seam: Vendure's persisted Promotion entities in the active channel vs. our
 * `catalogPromotions` shop-API projection and the order calculator's line
 * discounts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { run, startServer, type IntegrationServer } from "./harness";
import { seedCatalog } from "./fixtures";
import { parna } from "./lines";
import { addLine, applyCoupon, completeCheckout, newShopper, transitionTo } from "./shop";

let server: IntegrationServer;
let parnaVariantId: string;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  const sku = parna({ material: "int-pamut" }).sku;
  const { productVariants } = await run(
    server.admin,
    `query($sku: String!) {
      productVariants(options: { filter: { sku: { eq: $sku } } }) { items { id } }
    }`,
    { sku },
    z.object({ productVariants: z.object({ items: z.array(z.object({ id: z.string() })) }) })
  );
  const variant = productVariants.items[0];

  if (variant === undefined) {
    throw new Error(`Missing seeded variant for sku ${sku}`);
  }

  parnaVariantId = variant.id;
});

afterAll(async () => {
  await server.stop();
});

const CatalogPromotionsSchema = z.object({
  catalogPromotions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.enum(["percentage", "fixed", "freeShipping", "buyXGetY"]),
      scope: z.enum(["item", "order", "shipping"]),
      value: z.number(),
      variantIds: z.array(z.string()),
      facetValueIds: z.array(z.string()),
      conditions: z.array(
        z.object({
          kind: z.enum(["minimumOrderAmount", "containsProducts", "hasFacetValues", "buyXGetY"]),
          amount: z.number().nullable(),
          taxInclusive: z.boolean().nullable(),
          minimum: z.number().nullable(),
          variantIds: z.array(z.string()),
          facetValueIds: z.array(z.string()),
          amountX: z.number().nullable(),
          variantIdsX: z.array(z.string()),
          amountY: z.number().nullable(),
          variantIdsY: z.array(z.string()),
        })
      ),
    })
  ),
});

async function createPromotion(input: Record<string, unknown>): Promise<string> {
  const { createPromotion: created } = await run(
    server.admin,
    `mutation($input: CreatePromotionInput!) {
      createPromotion(input: $input) { __typename ... on Promotion { id } }
    }`,
    { input },
    z.object({ createPromotion: z.object({ id: z.string() }) })
  );

  return created.id;
}

describe("catalogPromotions shop API and order line discounts", () => {
  it("exposes an active single-item percentage sale and applies it to the order line", async () => {
    const promoId = await createPromotion({
      enabled: true,
      conditions: [
        {
          code: "contains_products",
          arguments: [
            { name: "minimum", value: "1" },
            { name: "productVariantIds", value: JSON.stringify([parnaVariantId]) },
          ],
        },
      ],
      actions: [
        {
          code: "products_percentage_discount",
          arguments: [
            { name: "discount", value: "20" },
            { name: "productVariantIds", value: JSON.stringify([parnaVariantId]) },
          ],
        },
      ],
      translations: [{ languageCode: "hu", name: "Készletes akció" }],
    });

    await createPromotion({
      enabled: true,
      couponCode: "ONLY-CODE",
      conditions: [],
      actions: [
        {
          code: "products_percentage_discount",
          arguments: [
            { name: "discount", value: "15" },
            { name: "productVariantIds", value: JSON.stringify([parnaVariantId]) },
          ],
        },
      ],
      translations: [{ languageCode: "hu", name: "Kuponos akció" }],
    });

    const multiBuyId = await createPromotion({
      enabled: true,
      conditions: [
        {
          code: "contains_products",
          arguments: [
            { name: "minimum", value: "2" },
            { name: "productVariantIds", value: JSON.stringify([parnaVariantId]) },
          ],
        },
      ],
      actions: [
        {
          code: "products_percentage_discount",
          arguments: [
            { name: "discount", value: "25" },
            { name: "productVariantIds", value: JSON.stringify([parnaVariantId]) },
          ],
        },
      ],
      translations: [{ languageCode: "hu", name: "Kettőtől olcsóbb" }],
    });

    const shopper = newShopper(server);
    const { catalogPromotions } = await run(
      shopper.client,
      `query {
        catalogPromotions {
          id name kind scope value variantIds facetValueIds
          conditions {
            kind amount taxInclusive minimum variantIds facetValueIds
            amountX variantIdsX amountY variantIdsY
          }
        }
      }`,
      {},
      CatalogPromotionsSchema
    );

    expect(catalogPromotions).toEqual(
      expect.arrayContaining([
        {
          id: promoId,
          name: "Készletes akció",
          kind: "percentage",
          scope: "item",
          value: 20,
          variantIds: [parnaVariantId],
          facetValueIds: [],
          conditions: [],
        },
        {
          id: multiBuyId,
          name: "Kettőtől olcsóbb",
          kind: "percentage",
          scope: "item",
          value: 25,
          variantIds: [parnaVariantId],
          facetValueIds: [],
          conditions: [
            {
              kind: "containsProducts",
              amount: null,
              taxInclusive: null,
              minimum: 2,
              variantIds: [parnaVariantId],
              facetValueIds: [],
              amountX: null,
              variantIdsX: [],
              amountY: null,
              variantIdsY: [],
            },
          ],
        },
      ])
    );
    expect(catalogPromotions.some((entry) => entry.name === "Kuponos akció")).toBe(false);

    await addLine(shopper, parna({ material: "int-pamut" }));

    const { activeOrder } = await run(
      shopper.client,
      `query {
        activeOrder {
          subTotalWithTax
          lines {
            linePriceWithTax
            discountedLinePriceWithTax
            discounts { description amountWithTax adjustmentSource }
          }
        }
      }`,
      {},
      z.object({
        activeOrder: z.object({
          subTotalWithTax: z.number(),
          lines: z.array(
            z.object({
              linePriceWithTax: z.number(),
              discountedLinePriceWithTax: z.number(),
              discounts: z.array(
                z.object({
                  description: z.string(),
                  amountWithTax: z.number(),
                  adjustmentSource: z.string(),
                })
              ),
            })
          ),
        }),
      })
    );

    const line = activeOrder.lines[0];

    if (line === undefined) {
      throw new Error("Expected one order line");
    }

    expect(line.discountedLinePriceWithTax).toBe(Math.round(line.linePriceWithTax * 0.8));
    expect(line.discounts).toEqual([
      {
        description: "Készletes akció",
        amountWithTax: line.discountedLinePriceWithTax - line.linePriceWithTax,
        adjustmentSource: `PROMOTION:${promoId}`,
      },
    ]);
    expect(activeOrder.subTotalWithTax).toBe(line.discountedLinePriceWithTax);
  });
});

const PromotionUsageSchema = z.object({
  promotion: z.object({
    id: z.string(),
    usageCount: z.number(),
  }),
  promotionUsage: z.object({
    usedCount: z.number(),
    usageLimit: z.number().nullable(),
    remainingCount: z.number().nullable(),
    orders: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        state: z.string(),
        customerName: z.string().nullable(),
        currencyCode: z.string(),
        totalWithTax: z.number(),
        countsTowardLimit: z.boolean(),
      })
    ),
  }),
});

type PromotionUsageResult = z.infer<typeof PromotionUsageSchema>;

async function queryPromotionUsage(promotionId: string): Promise<PromotionUsageResult> {
  return run(
    server.admin,
    `query($promotionId: ID!) {
      promotion(id: $promotionId) {
        id
        usageCount
      }
      promotionUsage(promotionId: $promotionId) {
        usedCount
        usageLimit
        remainingCount
        orders {
          id
          code
          state
          customerName
          currencyCode
          totalWithTax
          countsTowardLimit
        }
      }
    }`,
    { promotionId },
    PromotionUsageSchema
  );
}

describe("promotionUsage admin API and Promotion.usageCount", () => {
  it("tracks placed orders, ignores active baskets, and excludes cancelled orders from the limit", async () => {
    const couponPromoId = await createPromotion({
      enabled: true,
      couponCode: "TRACK-ME-2",
      usageLimit: 2,
      conditions: [],
      actions: [
        {
          code: "order_percentage_discount",
          arguments: [{ name: "discount", value: "10" }],
        },
      ],
      translations: [{ languageCode: "hu", name: "Követett kupon" }],
    });

    const activeBasketShopper = newShopper(server);
    await addLine(activeBasketShopper, parna({ material: "int-pamut" }));
    await applyCoupon(activeBasketShopper, "TRACK-ME-2");

    const beforePlacement = await queryPromotionUsage(couponPromoId);
    expect(beforePlacement.promotion.usageCount).toBe(0);
    expect(beforePlacement.promotionUsage).toEqual({
      usedCount: 0,
      usageLimit: 2,
      remainingCount: 2,
      orders: [],
    });

    const placedShopper = newShopper(server);
    await addLine(placedShopper, parna({ material: "int-pamut" }));
    await applyCoupon(placedShopper, "TRACK-ME-2");
    await completeCheckout(placedShopper);
    const transition = await transitionTo(placedShopper, "ArrangingPayment");

    if (!("order" in transition)) {
      throw new Error(`Unexpected transition refusal: ${JSON.stringify(transition.refusal)}`);
    }

    const placedOrder = transition.order;

    const afterPlacement = await queryPromotionUsage(couponPromoId);
    expect(afterPlacement.promotion.usageCount).toBe(1);
    expect(afterPlacement.promotionUsage.usedCount).toBe(1);
    expect(afterPlacement.promotionUsage.usageLimit).toBe(2);
    expect(afterPlacement.promotionUsage.remainingCount).toBe(1);
    expect(afterPlacement.promotionUsage.orders).toHaveLength(1);
    expect(afterPlacement.promotionUsage.orders[0]).toMatchObject({
      code: placedOrder.code,
      state: "ArrangingPayment",
      currencyCode: "HUF",
      totalWithTax: placedOrder.totalWithTax,
      countsTowardLimit: true,
    });

    const placedOrderId = afterPlacement.promotionUsage.orders[0]?.id;

    if (!placedOrderId) {
      throw new Error("Expected placed order ID");
    }

    await run(
      server.admin,
      `mutation($input: CancelOrderInput!) {
        cancelOrder(input: $input) {
          __typename
          ... on Order { id state }
        }
      }`,
      { input: { orderId: placedOrderId, cancelShipping: true } },
      z.unknown()
    );

    const afterCancel = await queryPromotionUsage(couponPromoId);
    expect(afterCancel.promotion.usageCount).toBe(0);
    expect(afterCancel.promotionUsage.usedCount).toBe(0);
    expect(afterCancel.promotionUsage.remainingCount).toBe(2);
    expect(afterCancel.promotionUsage.orders).toHaveLength(1);
    expect(afterCancel.promotionUsage.orders[0]).toMatchObject({
      id: placedOrderId,
      code: placedOrder.code,
      state: "Cancelled",
      countsTowardLimit: false,
    });
  });
});
