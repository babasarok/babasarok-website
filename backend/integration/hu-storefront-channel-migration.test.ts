/**
 * Seam: the hu-storefront-channel migration (ADR 0025) vs. a database in the
 * old layout, where the default channel is the HU storefront. The fixture
 * builds a live shop on the new layout, then removes the `hu` channel so
 * every HU row sits in the default channel only — as production does before
 * the deploy — while the EUR storefront keeps its own rows. The migration
 * must give `hu` the default channel's settings, the HU catalog, prices,
 * methods, promotions, roles, open baskets, draft orders and customers;
 * leave EUR orders and EUR promotions out; and change nothing when it runs
 * again.
 */
import {
  CacheService,
  ChannelEvent,
  ChannelService,
  EventBus,
  RequestContextService,
} from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { HU_STOREFRONT_CHANNEL_STATEMENTS } from "../dist/migrations/1796800000000-hu-storefront-channel";
import { env } from "../dist/env";
import { ChannelSetupPlugin } from "../dist/plugins/setup/channel-setup.plugin";
import { eurShopper, seedEurReadyMade } from "./eur-storefront";
import { run, startServer, type IntegrationServer } from "./harness";
import {
  activeOrder,
  addLine,
  completeCheckout,
  newShopper,
  transitionTo,
  type Order,
  type Shopper,
} from "./shop";

const EUR_CHANNEL_TOKEN = "hu-migration-eur-token";
const SKU = "hu-migration-kesz";

let server: IntegrationServer;
let pool: Pool;
let huShopper: Shopper;
let huBasket: Order;
let huOrderCode: string;
let eurOrderCode: string;
let eurPromotionId: string;
let draftOrderId: string;

async function runMigration(): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    for (const statement of HU_STOREFRONT_CHANNEL_STATEMENTS) {
      await client.query(statement);
    }

    await client.query("COMMIT");
  } finally {
    client.release();
  }
}

async function channelIdOf(code: string): Promise<number> {
  const result = await pool.query<{ id: number }>(`SELECT id FROM channel WHERE code = $1`, [code]);
  const id = result.rows.at(0)?.id;

  if (id === undefined) {
    throw new Error(`No channel ${code}.`);
  }

  return id;
}

async function inChannel(table: string, column: string, id: number | string): Promise<string[]> {
  const result = await pool.query<{ code: string }>(
    `SELECT c.code FROM ${table} j JOIN channel c ON c.id = j."channelId" WHERE j."${column}" = $1`,
    [id]
  );

  return result.rows.map((row) => row.code).toSorted();
}

async function membershipCounts(): Promise<Record<string, number>> {
  const tables = [
    "product_channels_channel",
    "product_variant_channels_channel",
    "promotion_channels_channel",
    "shipping_method_channels_channel",
    "payment_method_channels_channel",
    "order_channels_channel",
    "customer_channels_channel",
    "role_channels_channel",
    "product_variant_price",
    "search_index_item",
  ];
  const counts: Record<string, number> = {};

  for (const table of tables) {
    const result = await pool.query<{ count: string }>(`SELECT count(*) FROM ${table}`);
    counts[table] = Number(result.rows[0]?.count);
  }

  return counts;
}

async function orderIdOf(code: string): Promise<number> {
  const result = await pool.query<{ id: number }>(`SELECT id FROM "order" WHERE code = $1`, [code]);
  const id = result.rows.at(0)?.id;

  if (id === undefined) {
    throw new Error(`No order ${code}.`);
  }

  return id;
}

/** Puts the database back into the old layout: every HU row in the default channel only. */
async function restoreOldLayout(): Promise<void> {
  const huId = await channelIdOf("hu");
  const defaultId = await channelIdOf("__default_channel__");

  await pool.query(`UPDATE session SET "activeChannelId" = $1 WHERE "activeChannelId" = $2`, [
    defaultId,
    huId,
  ]);
  await pool.query(`DELETE FROM product_variant_price WHERE "channelId" = $1`, [huId]);
  await pool.query(`DELETE FROM search_index_item WHERE "channelId" = $1`, [huId]);
  await pool.query(`DELETE FROM channel WHERE id = $1`, [huId]);
}

/** The migration re-creates `hu` under a new id; in production the server
 * boots after it with empty in-memory caches, here the running server drops
 * its cached channels and stock-location channels. */
async function forgetCachedChannels(): Promise<void> {
  await server.app.get(CacheService).invalidateTags(["StockLocation"]);

  const ctx = await server.app.get(RequestContextService).create({ apiType: "admin" });
  const defaultChannel = await server.app.get(ChannelService).getDefaultChannel(ctx);

  await server.app.get(EventBus).publish(new ChannelEvent(ctx, defaultChannel, "updated"));
}

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });
  pool = new Pool({ connectionString: env.databaseUrl, max: 2 });

  await seedEurReadyMade(server, {
    name: "HU migráció késztermék",
    slug: "hu-migracio-kesztermek",
    sku: SKU,
    hufPrice: 15_000,
    eurPrice: 1999,
  });

  huShopper = newShopper(server);
  huBasket = await addLine(huShopper, { sku: SKU, quantity: 1 });
  huOrderCode = huBasket.code;

  const eur = await eurShopper(server, EUR_CHANNEL_TOKEN, SKU);
  const { activeOrder } = await run(
    eur.client,
    `query { activeOrder { code } }`,
    {},
    z.object({ activeOrder: z.object({ code: z.string() }) })
  );
  eurOrderCode = activeOrder.code;

  const { createDraftOrder } = await run(
    server.admin,
    `mutation { createDraftOrder { id } }`,
    {},
    z.object({ createDraftOrder: z.object({ id: z.string() }) })
  );
  draftOrderId = createDraftOrder.id;

  server.admin.setChannelToken(EUR_CHANNEL_TOKEN);

  try {
    const { createPromotion } = await run(
      server.admin,
      `mutation($input: CreatePromotionInput!) {
        createPromotion(input: $input) { ... on Promotion { id } }
      }`,
      {
        input: {
          enabled: true,
          conditions: [
            {
              code: "minimum_order_amount",
              arguments: [
                { name: "amount", value: "5000" },
                { name: "taxInclusive", value: "true" },
              ],
            },
          ],
          actions: [{ code: "free_shipping", arguments: [] }],
          translations: [{ languageCode: "hu", name: "EUR ingyenes szállítás", description: "" }],
        },
      },
      z.object({ createPromotion: z.object({ id: z.string() }) })
    );

    eurPromotionId = createPromotion.id;
  } finally {
    server.admin.setChannelToken("babasarok-hu");
  }

  await restoreOldLayout();
  await runMigration();
  await forgetCachedChannels();
});

afterAll(async () => {
  await pool.end();
  await server.stop();
});

describe("the hu-storefront-channel migration", () => {
  it("creates the hu channel from the default channel's settings", async () => {
    const result = await pool.query<{
      token: string;
      defaultCurrencyCode: string;
      pricesIncludeTax: boolean;
      same_settings: boolean;
    }>(
      `SELECT h.token, h."defaultCurrencyCode", h."pricesIncludeTax",
         h."customFieldsVatmode" IS NOT DISTINCT FROM d."customFieldsVatmode"
           AND h."defaultTaxZoneId" = d."defaultTaxZoneId"
           AND h."sellerId" = d."sellerId" AS same_settings
       FROM channel h, channel d
       WHERE h.code = 'hu' AND d.code = '__default_channel__'`
    );

    expect(result.rows).toEqual([
      {
        token: "babasarok-hu",
        defaultCurrencyCode: "HUF",
        pricesIncludeTax: true,
        same_settings: true,
      },
    ]);
  });

  it("puts the HU catalog and its HUF price in hu, keeping EUR membership", async () => {
    const variant = await pool.query<{ id: number; productId: number }>(
      `SELECT id, "productId" FROM product_variant WHERE sku = $1`,
      [SKU]
    );
    const row = variant.rows[0];

    expect(row).toBeDefined();
    expect(await inChannel("product_channels_channel", "productId", row?.productId ?? 0)).toEqual([
      "__default_channel__",
      "eur",
      "hu",
    ]);

    const prices = await pool.query<{ code: string; currencyCode: string; price: number }>(
      `SELECT c.code, p."currencyCode", p.price FROM product_variant_price p
       JOIN channel c ON c.id = p."channelId" WHERE p."variantId" = $1 ORDER BY c.code`,
      [row?.id]
    );

    expect(prices.rows).toEqual([
      { code: "__default_channel__", currencyCode: "HUF", price: 15_000 },
      { code: "eur", currencyCode: "EUR", price: 1999 },
      { code: "hu", currencyCode: "HUF", price: 15_000 },
    ]);
  });

  it("moves the open HU basket into hu and leaves the EUR basket in eur", async () => {
    expect(
      await inChannel("order_channels_channel", "orderId", await orderIdOf(huOrderCode))
    ).toEqual(["__default_channel__", "hu"]);
    expect(
      await inChannel("order_channels_channel", "orderId", await orderIdOf(eurOrderCode))
    ).toEqual(["__default_channel__", "eur"]);
  });

  it("keeps the HU shopper's session through the deploy, then finds its basket in hu and places it", async () => {
    // Until the new site is live, its requests carry no channel token. The
    // refusal must not look like a rejected session (src/lib/basket/
    // tokenRejection.ts), or the site would drop the basket's session.
    huShopper.client.setChannelToken("");

    const refusal: unknown = await run(
      huShopper.client,
      `query { activeOrder { code } }`,
      {},
      z.unknown()
    ).catch((error: unknown) => error);

    expect(refusal).toMatchObject({
      response: { status: 200, errors: [{ extensions: { code: "USER_INPUT_ERROR" } }] },
    });

    huShopper.client.setChannelToken("babasarok-hu");

    const basket = await activeOrder(huShopper);

    expect(basket).toMatchObject({
      code: huOrderCode,
      totalQuantity: 1,
      subTotalWithTax: huBasket.subTotalWithTax,
    });

    await completeCheckout(huShopper);

    expect(await transitionTo(huShopper, "ArrangingPayment")).toMatchObject({
      order: { code: huOrderCode, state: "ArrangingPayment" },
    });
  });

  it("moves an existing draft order into hu", async () => {
    expect(await inChannel("order_channels_channel", "orderId", draftOrderId)).toEqual([
      "__default_channel__",
      "hu",
    ]);
  });

  it("gives hu the HU promotions and methods but not the EUR ones", async () => {
    expect(await inChannel("promotion_channels_channel", "promotionId", eurPromotionId)).toEqual([
      "__default_channel__",
      "eur",
    ]);

    const methods = await pool.query<{ code: string; channels: string }>(
      `SELECT m.code, string_agg(c.code, ',' ORDER BY c.code) AS channels
       FROM shipping_method m
       JOIN shipping_method_channels_channel j ON j."shippingMethodId" = m.id
       JOIN channel c ON c.id = j."channelId"
       WHERE m."deletedAt" IS NULL GROUP BY m.code ORDER BY m.code`
    );

    for (const method of methods.rows) {
      const expected =
        method.code === "gls-sk-home" ? "__default_channel__,eur" : "__default_channel__,hu";

      expect({ code: method.code, channels: method.channels }).toEqual({
        code: method.code,
        channels: expected,
      });
    }

    const payments = await pool.query<{ code: string; in_hu: boolean }>(
      `SELECT m.code, EXISTS (
         SELECT 1 FROM payment_method_channels_channel j JOIN channel c ON c.id = j."channelId"
         WHERE j."paymentMethodId" = m.id AND c.code = 'hu'
       ) AS in_hu
       FROM payment_method m ORDER BY m.code`
    );

    expect(payments.rows).toEqual([
      { code: "bank-transfer", in_hu: true },
      { code: "barion", in_hu: true },
    ]);
  });

  it("gives hu the SuperAdmin and Customer roles", async () => {
    const roles = await pool.query<{ code: string }>(
      `SELECT r.code FROM role r JOIN role_channels_channel j ON j."roleId" = r.id
       JOIN channel c ON c.id = j."channelId" WHERE c.code = 'hu' ORDER BY r.code`
    );

    expect(roles.rows.map((role) => role.code)).toEqual(
      expect.arrayContaining(["__customer_role__", "__super_admin_role__"])
    );
  });

  it("changes nothing when it runs again", async () => {
    const before = await membershipCounts();

    await runMigration();

    expect(await membershipCounts()).toEqual(before);
  });

  it("gets the buyer languages from the boot seed when it was migrated without one", async () => {
    await pool.query(`UPDATE channel SET "availableLanguageCodes" = 'hu,en' WHERE code = 'hu'`);

    await server.app.get(ChannelSetupPlugin).onApplicationBootstrap();

    const result = await pool.query<{ availableLanguageCodes: string }>(
      `SELECT "availableLanguageCodes" FROM channel WHERE code = 'hu'`
    );

    expect(result.rows[0]?.availableLanguageCodes.split(",")).toEqual(
      expect.arrayContaining(["hu", "en", "sk"])
    );
  });
});
