/**
 * Seam: the 27% HU TaxRate (roadmap epic 7, ADR 0021 §6's invoice input).
 * Booting seeds the rate for the channel's default zone and the catalog's
 * tax category; placed orders extract ÁFA at 27% in the tax summary while
 * the buyer's gross prices — lines and shipping — stay what they always
 * were. Shipping carries the 27% too. TaxRate values are percents in
 * Vendure (27 = 27%).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { szalag } from "./lines";
import {
  addLine,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
} from "./shop";

let server: IntegrationServer;

const AdminTaxRatesSchema = z.object({
  taxRates: z.object({
    items: z.array(
      z.object({
        name: z.string(),
        value: z.number(),
        enabled: z.boolean(),
        zone: z.object({ name: z.string() }),
        category: z.object({ name: z.string() }),
      })
    ),
  }),
});

const ADMIN_TAX_RATES_QUERY = `query {
  taxRates { items { name value enabled zone { name } category { name } } }
}`;

const OrderTaxSchema = z.object({
  orders: z.object({
    items: z.array(
      z.object({
        state: z.string(),
        total: z.number(),
        totalWithTax: z.number(),
        taxSummary: z.array(
          z.object({
            description: z.string(),
            taxRate: z.number(),
            taxBase: z.number(),
            taxTotal: z.number(),
          })
        ),
        lines: z.array(z.object({ taxRate: z.number(), linePriceWithTax: z.number() })),
        shippingLines: z.array(z.object({ priceWithTax: z.number() })),
      })
    ),
  }),
});

const ADMIN_ORDER_TAX_QUERY = `query($code: String!) {
  orders(options: { filter: { code: { eq: $code } } }) {
    items {
      state
      total
      totalWithTax
      taxSummary { description taxRate taxBase taxTotal }
      lines { taxRate linePriceWithTax }
      shippingLines { priceWithTax }
    }
  }
}`;

const ADMIN_SHIPPING_SCHEMA = z.object({
  shippingMethods: z.object({
    items: z.array(
      z.object({
        code: z.string(),
        calculator: z.object({
          code: z.string(),
          args: z.array(z.object({ name: z.string(), value: z.string() })),
        }),
      })
    ),
  }),
});

const ADMIN_SHIPPING_QUERY = `query {
  shippingMethods { items { code calculator { code args { name value } } } }
}`;

async function placedOrder(): Promise<string> {
  const shopper = newShopper(server);

  await addLine(shopper, szalag(120));
  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, "gls-elore-utalas");
  await setOrderNotes(shopper, { message: "", termsAccepted: true });

  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return result.order.code;
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
});

afterAll(async () => {
  await server.stop();
});

describe("27% HU TaxRate", () => {
  it("is seeded for the catalog's category and the default zone", async () => {
    const data = await run(server.admin, ADMIN_TAX_RATES_QUERY, {}, AdminTaxRatesSchema);

    const rate = data.taxRates.items.find((item) => item.value === 27);

    expect(rate).toMatchObject({
      name: "HU ÁFA 27%",
      enabled: true,
      zone: { name: "babasarok-default" },
      category: { name: "Standard Tax" },
    });
  });

  it("extracts ÁFA on a placed order without moving the buyer's prices", async () => {
    const code = await placedOrder();
    const data = await run(server.admin, ADMIN_ORDER_TAX_QUERY, { code }, OrderTaxSchema);

    const order = data.orders.items.at(0);
    const shipping = order?.shippingLines.at(0);

    if (order === undefined || shipping === undefined) {
      throw new Error(`placed order ${code} not found (or without shipping line)`);
    }

    const linesTotal = order.lines.reduce((sum, line) => sum + line.linePriceWithTax, 0);

    expect(order.lines).toHaveLength(1);
    expect(shipping.priceWithTax).toBe(2500);
    expect(order.totalWithTax).toBe(linesTotal + shipping.priceWithTax);

    // Product lines and shipping land as two entries (different description);
    // both must be the 27% rate — nothing at 0% may remain.
    expect(order.taxSummary).toHaveLength(2);

    for (const entry of order.taxSummary) {
      expect(entry.taxRate).toBe(27);
      expect(Math.abs(entry.taxTotal / entry.taxBase - 0.27)).toBeLessThan(0.01);
    }

    expect(order.taxSummary.reduce((sum, entry) => sum + entry.taxBase + entry.taxTotal, 0)).toBe(
      order.totalWithTax
    );
    expect(order.total).toBeLessThan(order.totalWithTax);

    for (const line of order.lines) {
      expect(line.taxRate).toBe(27);
    }

    const method = await run(server.admin, ADMIN_SHIPPING_QUERY, {}, ADMIN_SHIPPING_SCHEMA);

    for (const item of method.shippingMethods.items) {
      expect(item.calculator.args.find((arg) => arg.name === "taxRate")).toMatchObject({
        value: "27",
      });
    }
  });
});
