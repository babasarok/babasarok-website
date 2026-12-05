/**
 * Seam: the channel's VAT-mode switch (plugins/tax) vs. the price surfaces
 * Vendure derives from the default zone's Standard TaxRate row. The row holds
 * the channel's effective rate — 0 while the shop is alanyi adómentes, the
 * country standard under `standard` — so the boot seed, the owner's flip
 * through the admin API and the variant's price fields (net price,
 * priceWithTax, taxRateApplied) must all move together. TaxRate values are
 * percents in Vendure (27 = 27%).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { setChannelVatMode } from "./shop";

let server: IntegrationServer;

const KENDO_PRICE = 400;

const TaxRatesSchema = z.object({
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

const TAX_RATES_QUERY = `query {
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

type TaxRateRow = z.output<typeof TaxRatesSchema>["taxRates"]["items"][number];

function defaultZoneRate(items: TaxRateRow[]): TaxRateRow | undefined {
  return items.find(
    (item) => item.zone.name === "babasarok-default" && item.category.name === "Standard Tax"
  );
}

async function defaultZoneRateRow(): Promise<TaxRateRow> {
  const data = await run(server.admin, TAX_RATES_QUERY, {}, TaxRatesSchema);
  const row = defaultZoneRate(data.taxRates.items);

  if (row === undefined) {
    throw new Error("The default zone has no Standard TaxRate row.");
  }

  return row;
}

/** The zone's rate row after the flip listener settled (it runs post-commit, off the mutation's response). */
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

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
});

afterAll(async () => {
  await server.stop();
});

describe("the zone's effective VAT rate", () => {
  it("seeds 0 while the shop is alanyi adómentes, and prices the catalog without VAT", async () => {
    const row = await defaultZoneRateRow();
    const variant = await kendoVariant();

    expect(row).toMatchObject({ name: "HU ÁFA 0%", value: 0, enabled: true });
    expect(variant.taxRateApplied.value).toBe(0);
    expect(variant.price).toBe(KENDO_PRICE);
    expect(variant.priceWithTax).toBe(KENDO_PRICE);
  });

  it("follows the owner's switch to standard: the row and the price surfaces move", async () => {
    await setChannelVatMode(server, "standard");

    try {
      await settledDefaultZoneRate({ value: 27, name: "HU ÁFA 27%" });

      const variant = await kendoVariant();

      expect(variant.taxRateApplied.value).toBe(27);
      expect(variant.priceWithTax).toBe(KENDO_PRICE);
      expect(variant.price).toBeLessThan(KENDO_PRICE);
      expect(Math.abs(variant.priceWithTax / variant.price - 1.27)).toBeLessThan(0.01);
    } finally {
      await setChannelVatMode(server, "aam");
    }
  });

  it("restores the AAM surfaces when the owner switches back", async () => {
    await setChannelVatMode(server, "standard");
    await settledDefaultZoneRate({ value: 27, name: "HU ÁFA 27%" });

    await setChannelVatMode(server, "aam");
    await settledDefaultZoneRate({ value: 0, name: "HU ÁFA 0%" });

    const variant = await kendoVariant();

    expect(variant.taxRateApplied.value).toBe(0);
    expect(variant.price).toBe(KENDO_PRICE);
    expect(variant.priceWithTax).toBe(KENDO_PRICE);
  });
});
