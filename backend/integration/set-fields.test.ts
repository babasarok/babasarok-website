/**
 * Seam 2: the shop API's `Order.setDiscounts` / `OrderLine.setState` against
 * what Vendure actually applied. The fields are computed by the same
 * allocation the promotions use, but resolved in a separate GraphQL pass over
 * the order Vendure hands to the resolvers; this checks they never drift from
 * the booked order-level discount or from the real order lines and quantities.
 * The group ids are the promotions' ids (ADR 0014).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { feszek, kendo, parna, szalag, takaro } from "./lines";
import { addLine, newShopper, type Order } from "./shop";

const PAMUT = { material: "int-pamut" } as const;
const VASZON = { material: "int-vaszon" } as const;

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
});

afterAll(async () => {
  await server.stop();
});

function appliedSetDiscount(order: Order): number {
  return order.discounts
    .filter((entry) => order.setDiscounts.some((instance) => instance.title === entry.description))
    .reduce((sum, entry) => sum - entry.amountWithTax, 0);
}
function lineWith(order: Order, skuPart: string): Order["lines"][number] {
  const line = order.lines.find((candidate) => candidate.productVariant.sku.includes(skuPart));

  if (line === undefined) {
    throw new Error(`No line with ${skuPart}`);
  }

  return line;
}

describe("exposed set discounts and line states", () => {
  it("lists instances that add up to the applied discount and reference real lines", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, parna(PAMUT, { quantity: 2 }));
    await addLine(shopper, takaro(PAMUT));

    const order = await addLine(shopper, feszek(PAMUT, PAMUT));
    const instances = order.setDiscounts;

    // The fészek has no partner in the basket, so only the Alap szett forms.
    expect(instances.map((instance) => [instance.title, instance.amount])).toEqual([
      ["Alap szett", 1500],
    ]);
    expect(instances.reduce((sum, instance) => sum + instance.amount, 0)).toBe(
      appliedSetDiscount(order)
    );

    const parnaLine = lineWith(order, "int-parna");
    const takaroLine = lineWith(order, "int-takaro");

    expect(instances[0]?.lines).toEqual([
      { orderLineId: parnaLine.id, units: 1 },
      { orderLineId: takaroLine.id, units: 1 },
    ]);

    for (const line of order.lines) {
      const units = instances.flatMap((instance) =>
        instance.lines.filter((member) => member.orderLineId === line.id)
      );
      const covered = units.reduce((sum, member) => sum + member.units, 0);

      expect(covered).toBeLessThanOrEqual(line.quantity);

      // A member line of a set that cannot form stays pending (the fészek's
      // partner is not in the basket).
      if (covered === 0) {
        expect(line.setState).toMatchObject({ kind: "PENDING_PARTNER", coveredUnits: 0 });
      } else {
        expect(line.setState).toMatchObject({ kind: "ACTIVE", coveredUnits: covered });
      }
    }

    // The group id is the promotion's id — the same id the site keys on.
    expect(parnaLine.setState?.groupId).toBe(instances[0]?.groupId);
  });

  it("exposes the clamped amount, not the set's nominal one", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, feszek(PAMUT, PAMUT));
    await addLine(shopper, szalag(100));

    const order = await addLine(shopper, kendo());

    expect(order.setDiscounts.map((instance) => instance.amount)).toEqual([2400]);
    expect(appliedSetDiscount(order)).toBe(2400);
  });

  it("offers a material sync from the partner line when its material is offered", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, parna(PAMUT));

    const order = await addLine(shopper, takaro(VASZON));

    expect(appliedSetDiscount(order)).toBe(0);
    expect(lineWith(order, "int-takaro").setState).toMatchObject({
      kind: "PENDING_MATERIAL",
      materialSyncFromLineId: lineWith(order, "int-parna").id,
    });
  });

  it("projects sets from the promotions and related groups from private top-level collections", async () => {
    const { productGroups } = await run(
      server.newShopSession(),
      `query { productGroups { id kind label discount productIds } }`,
      {},
      z.object({
        productGroups: z.array(
          z.object({
            id: z.string(),
            kind: z.string(),
            label: z.string(),
            discount: z.number().nullable(),
            productIds: z.array(z.string()),
          })
        ),
      })
    );

    const alap = productGroups.find((group) => group.label === "Alap szett");

    expect(alap).toMatchObject({
      kind: "set",
      discount: 1500,
      productIds: ["int-parna", "int-takaro"],
    });
    expect(productGroups).toContainEqual({
      id: "int-kiegeszito",
      kind: "related",
      label: "Kiegészítők",
      discount: null,
      productIds: ["int-parna", "int-kendo"],
    });
  });
});
