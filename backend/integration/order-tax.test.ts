/**
 * Seam: the channel's VAT mode (plugins/tax) vs. Vendure's catalog price
 * surfaces and order calculator. Booting seeds the default zone's TaxRate to
 * the VAT mode's effective rate (0 while the shop is alanyi adómentes) and the
 * catalog's tax category, and moves the shipping methods onto the VAT-mode
 * calculator. While the shop is alanyi adómentes (the default) catalog
 * variants and placed orders carry no VAT; after the owner's switch to
 * standard — which the VatModeRatePlugin follows onto the rate row — catalog
 * prices and orders extract 27% on lines and shipping, and switching back
 * restores AAM. The buyer's gross prices never move. TaxRate values are
 * percents in Vendure (27 = 27%).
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

const KENDO_PRICE = 400;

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

const VariantSchema = z.object({
  price: z.number(),
  priceWithTax: z.number(),
  taxRateApplied: z.object({ value: z.number() }),
});

const ProductSchema = z.object({
  product: z.object({ variants: z.array(VariantSchema) }).nullable(),
});

const KENDO_PRICE_QUERY = `query {
  product(slug: "int-kendo") { variants { price priceWithTax taxRateApplied { value } } }
}`;

type TaxRateRow = z.output<typeof AdminTaxRatesSchema>["taxRates"]["items"][number];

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

async function defaultZoneRateRow(): Promise<TaxRateRow> {
  const data = await run(server.admin, ADMIN_TAX_RATES_QUERY, {}, AdminTaxRatesSchema);
  const row = data.taxRates.items.find(
    (item) => item.zone.name === "babasarok-default" && item.category.name === "Standard Tax"
  );

  if (row === undefined) {
    throw new Error("The default zone has no Standard TaxRate row.");
  }

  return row;
}

async function settledDefaultZoneRate(expectation: { value: number; name: string }): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const row = await defaultZoneRateRow();

    if (row.enabled && row.value === expectation.value && row.name === expectation.name) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(
    `The default zone's TaxRate did not reach ${expectation.name} (${String(expectation.value)}) in 10 s.`
  );
}

async function kendoVariant(): Promise<z.output<typeof VariantSchema>> {
  const shop = server.newShopSession();
  const data = await run(shop, KENDO_PRICE_QUERY, {}, ProductSchema);

  if (data.product === null) {
    throw new Error("The shop API returned no product for slug int-kendo.");
  }

  const variant = data.product.variants.at(0);

  if (variant === undefined) {
    throw new Error("The fixture product has no variant.");
  }

  return variant;
}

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
    const rate = await defaultZoneRateRow();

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
    const variant = await kendoVariant();

    expect(variant.taxRateApplied.value).toBe(0);
    expect(variant.price).toBe(KENDO_PRICE);
    expect(variant.priceWithTax).toBe(KENDO_PRICE);

    const order = await placedOrderTax();
    const linesTotal = order.lines.reduce((sum, line) => sum + line.linePriceWithTax, 0);

    expect(order.shippingLines[0]?.priceWithTax).toBe(2500);
    expect(order.totalWithTax).toBe(linesTotal + 2500);
    expect(order.total).toBe(order.totalWithTax);
    expect(order.taxSummary.every((entry) => entry.taxTotal === 0)).toBe(true);
    expect(order.lines.every((line) => line.taxRate === 0)).toBe(true);
  });

  it("extracts 27% on catalog prices, lines and shipping once the owner switches to standard, and restores AAM on switch-back", async () => {
    await setChannelVatMode(server, "standard");

    try {
      await settledDefaultZoneRate({ value: 27, name: "HU ÁFA 27%" });

      const standardVariant = await kendoVariant();

      expect(standardVariant.taxRateApplied.value).toBe(27);
      expect(standardVariant.priceWithTax).toBe(KENDO_PRICE);
      expect(standardVariant.price).toBeLessThan(KENDO_PRICE);
      expect(Math.abs(standardVariant.priceWithTax / standardVariant.price - 1.27)).toBeLessThan(
        0.01
      );

      const order = await placedOrderTax();
      const linesTotal = order.lines.reduce((sum, line) => sum + line.linePriceWithTax, 0);

      expect(order.shippingLines[0]?.priceWithTax).toBe(2500);
      expect(order.totalWithTax).toBe(linesTotal + 2500);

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

    await settledDefaultZoneRate({ value: 0, name: "HU ÁFA 0%" });

    const restoredVariant = await kendoVariant();

    expect(restoredVariant.taxRateApplied.value).toBe(0);
    expect(restoredVariant.price).toBe(KENDO_PRICE);
    expect(restoredVariant.priceWithTax).toBe(KENDO_PRICE);
  });
});
