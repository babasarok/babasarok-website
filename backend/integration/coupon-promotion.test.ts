/**
 * Seam: a coupon promotion (the stock order-percentage action behind a code)
 * inside Vendure's order calculator next to our set promotions, the native
 * free-shipping promotion and our order placement.
 *
 * What only this level sees: the coupon's percentage taken from the subtotal
 * after the set discount and without the delivery, the free-shipping
 * threshold judged after the coupon, and a one-use code counted as used once
 * its order is placed (our orders stop at ArrangingPayment).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { run, startServer, type IntegrationServer } from "./harness";
import { SET_GROUP_NAMES, seedCatalog, seedFreeShippingPromotion } from "./fixtures";
import { feszek, parna, takaro } from "./lines";
import type { RefusedError } from "./shop";
import {
  addLine,
  applyCoupon,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type Order,
  type Shopper,
} from "./shop";

const PAMUT = { material: "int-pamut" } as const;
const COUPON_NAME = "Kosár emlékeztető";
const FREE_SHIPPING_THRESHOLD = 60_000;

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await seedFreeShippingPromotion(server, FREE_SHIPPING_THRESHOLD);
});

afterAll(async () => {
  await server.stop();
});

async function createCoupon(couponCode: string, percent: number): Promise<void> {
  await run(
    server.admin,
    `mutation($input: CreatePromotionInput!) {
      createPromotion(input: $input) { __typename ... on Promotion { id } }
    }`,
    {
      input: {
        enabled: true,
        couponCode,
        usageLimit: 1,
        conditions: [],
        actions: [
          {
            code: "order_percentage_discount",
            arguments: [{ name: "discount", value: String(percent) }],
          },
        ],
        translations: [{ languageCode: "hu", name: COUPON_NAME }],
      },
    },
    z.object({ createPromotion: z.object({ id: z.string() }) })
  );
}

function discountNamed(order: Order, names: readonly string[]): number {
  return order.discounts
    .filter((entry) => names.includes(entry.description))
    .reduce((sum, entry) => sum - entry.amountWithTax, 0);
}

async function setBasket(): Promise<Shopper> {
  const shopper = newShopper(server);

  await addLine(shopper, feszek(PAMUT, PAMUT, 5));
  await addLine(shopper, parna(PAMUT));
  await addLine(shopper, takaro(PAMUT));

  return shopper;
}

describe("a coupon promotion in Vendure's order calculator", () => {
  it("takes its percentage after the set discount and loses the free delivery below the threshold", async () => {
    await createCoupon("INT-KOSAR-20", 20);

    const shopper = await setBasket();
    const before = await chooseShipping(shopper, "gls-elore-utalas");

    expect(discountNamed(before, SET_GROUP_NAMES)).toBe(1500);
    expect(before.shippingWithTax).toBe(0);
    expect(before.subTotalWithTax * 0.8).toBeLessThan(FREE_SHIPPING_THRESHOLD);

    const after = await applyCoupon(shopper, "int-kosar-20");
    const coupon = discountNamed(after, [COUPON_NAME]);

    expect(Math.abs(coupon - before.subTotalWithTax * 0.2)).toBeLessThanOrEqual(1);
    expect(discountNamed(after, SET_GROUP_NAMES)).toBe(1500);
    expect(after.subTotalWithTax).toBe(before.subTotalWithTax - coupon);
    expect(after.shippingWithTax).toBe(2500);
    expect(after.totalWithTax).toBe(after.subTotalWithTax + 2500);
  });

  it("refuses an unknown code", async () => {
    const shopper = await setBasket();

    await expect(applyCoupon(shopper, "NINCS-ILYEN")).rejects.toMatchObject({
      errorCode: "COUPON_CODE_INVALID_ERROR",
    } satisfies Partial<RefusedError>);
  });

  it("counts a one-use code as used once its order is placed", async () => {
    await createCoupon("INT-EGYSZER", 5);

    const first = await setBasket();

    await applyCoupon(first, "INT-EGYSZER");
    await setCustomer(first);
    await setAddress(first);
    await chooseShipping(first, "gls-elore-utalas");
    await setOrderNotes(first, { message: "", termsAccepted: true });

    const placed = await transitionTo(first, "ArrangingPayment");

    if ("refusal" in placed) {
      throw new Error(JSON.stringify(placed.refusal));
    }

    expect(discountNamed(placed.order, [COUPON_NAME])).toBeGreaterThan(0);

    const second = await setBasket();

    await expect(applyCoupon(second, "INT-EGYSZER")).rejects.toMatchObject({
      errorCode: "COUPON_CODE_LIMIT_ERROR",
    } satisfies Partial<RefusedError>);
  });
});
