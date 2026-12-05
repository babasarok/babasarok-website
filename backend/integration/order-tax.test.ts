/**
 * Seam: the channel's VAT mode (plugins/tax) vs. Vendure's order calculator.
 * Booting seeds the default zone's TaxRate to the VAT mode's effective rate
 * (0 while the shop is alanyi adómentes) and the catalog's tax category, and
 * moves the shipping methods onto the VAT-mode calculator. While the shop is
 * alanyi adómentes (the default) a placed order carries no VAT; after the
 * owner's switch to standard — which the VatModeRatePlugin follows onto the
 * rate row — it extracts 27% on lines and shipping. The buyer's gross prices
 * never move. TaxRate values are percents in Vendure (27 = 27%).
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
  setChannelVatMode,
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

async function placedOrderTax(): Promise<
  z.output<typeof OrderTaxSchema>["orders"]["items"][number]
> {
  const code = await placedOrder();
  const data = await run(server.admin, ADMIN_ORDER_TAX_QUERY, { code }, OrderTaxSchema);
  const order = data.orders.items.at(0);

  if (order === undefined || order.shippingLines.at(0) === undefined) {
    throw new Error(`placed order ${code} not found (or without shipping line)`);
  }

  return order;
}

describe("the VAT mode's tax lines", () => {
  it("seeds the VAT mode's effective rate for the catalog's category and the default zone", async () => {
    const data = await run(server.admin, ADMIN_TAX_RATES_QUERY, {}, AdminTaxRatesSchema);

    const rate = data.taxRates.items.find((item) => item.zone.name === "babasarok-default");

    expect(rate).toMatchObject({
      name: "HU ÁFA 0%",
      value: 0,
      enabled: true,
      zone: { name: "babasarok-default" },
      category: { name: "Standard Tax" },
    });
  });

  it("puts the shipping methods on the VAT-mode calculator, keeping their rate", async () => {
    const method = await run(server.admin, ADMIN_SHIPPING_QUERY, {}, ADMIN_SHIPPING_SCHEMA);

    for (const item of method.shippingMethods.items) {
      expect(item.calculator.code).toBe("vat-mode-shipping-calculator");
      expect(item.calculator.args.map((arg) => arg.name)).toEqual(["rate"]);
    }
  });

  it("extracts no VAT while the shop is alanyi adómentes, the buyer's prices unchanged", async () => {
    const order = await placedOrderTax();
    const linesTotal = order.lines.reduce((sum, line) => sum + line.linePriceWithTax, 0);

    expect(order.shippingLines[0]?.priceWithTax).toBe(2500);
    expect(order.totalWithTax).toBe(linesTotal + 2500);
    expect(order.total).toBe(order.totalWithTax);
    expect(order.taxSummary.every((entry) => entry.taxTotal === 0)).toBe(true);
    expect(order.lines.every((line) => line.taxRate === 0)).toBe(true);
  });

  it("extracts 27% on lines and shipping once the owner switches to standard", async () => {
    await setChannelVatMode(server, "standard");

    try {
      const order = await placedOrderTax();
      const linesTotal = order.lines.reduce((sum, line) => sum + line.linePriceWithTax, 0);

      expect(order.shippingLines[0]?.priceWithTax).toBe(2500);
      expect(order.totalWithTax).toBe(linesTotal + 2500);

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
      expect(order.lines.every((line) => line.taxRate === 27)).toBe(true);
    } finally {
      await setChannelVatMode(server, "aam");
    }
  });
});
