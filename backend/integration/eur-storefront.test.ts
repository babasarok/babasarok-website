/**
 * Seam: the storefront bootstrap's channel assignments and shipping checker
 * versus Vendure's order-level shipping eligibility calculation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CreateAddressInput } from "@vendure/common/lib/generated-types";
import {
  Channel,
  ChannelService,
  Country,
  CurrencyCode,
  LanguageCode,
  OrderService,
  RequestContextService,
  TaxRate,
  TransactionalConnection,
  Zone,
} from "@vendure/core";
import { z } from "zod";
import { ChannelSetupPlugin } from "../dist/plugins/setup/channel-setup.plugin";
import { STOREFRONTS } from "../src/shared/storefront";
import { run, startServer, type IntegrationServer } from "./harness";

let server: IntegrationServer;

const ChannelVatModeSchema = z.object({
  channels: z.object({
    items: z.array(z.object({ customFields: z.object({ vatMode: z.string() }) })),
  }),
});

const ShippingMethodDeliveryDaysSchema = z.object({
  shippingMethods: z.object({
    items: z.array(
      z.object({
        code: z.string(),
        customFields: z.object({
          estimatedDeliveryDaysMin: z.number().int().nullable(),
          estimatedDeliveryDaysMax: z.number().int().nullable(),
        }),
      })
    ),
  }),
});

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

describe("EUR storefront provisioning", () => {
  it("provisions the EUR channel and SK delivery without changing HU", async () => {
    const connection = server.app.get(TransactionalConnection);
    const requestContextService = server.app.get(RequestContextService);
    const channelService = server.app.get(ChannelService);
    const orderService = server.app.get(OrderService);
    const adminCtx = await requestContextService.create({ apiType: "admin" });
    const defaultChannel = await channelService.getDefaultChannel(adminCtx);
    const defaultChannelRow = await connection.getRepository(adminCtx, Channel).findOne({
      where: { id: defaultChannel.id },
      relations: {
        defaultShippingZone: true,
        defaultTaxZone: true,
        promotions: true,
        shippingMethods: true,
        stockLocations: true,
      },
    });
    const eurChannel = await connection.getRepository(adminCtx, Channel).findOne({
      where: { code: STOREFRONTS.eur.channel.code },
      relations: {
        defaultShippingZone: true,
        defaultTaxZone: true,
        paymentMethods: true,
        promotions: true,
        shippingMethods: true,
        stockLocations: true,
      },
    });

    expect(defaultChannelRow).not.toBeNull();
    expect(eurChannel).not.toBeNull();

    if (defaultChannelRow === null || eurChannel === null) {
      throw new Error("The HU and EUR channels must exist after bootstrap");
    }

    expect(defaultChannelRow.defaultCurrencyCode).toBe(CurrencyCode.HUF);
    expect(defaultChannelRow.availableCurrencyCodes).toEqual([CurrencyCode.HUF]);
    expect(defaultChannelRow.availableLanguageCodes).toEqual(
      expect.arrayContaining(["hu", "en", "sk"])
    );
    expect(defaultChannelRow.pricesIncludeTax).toBe(true);
    expect(defaultChannelRow.defaultTaxZone.name).toBe("babasarok-default");
    expect(defaultChannelRow.defaultShippingZone.name).toBe("babasarok-default");
    // The default channel is the admin superset (ADR 0025): it holds the EUR
    // delivery method too.
    expect(defaultChannelRow.shippingMethods.map((method) => method.code).toSorted()).toEqual([
      "gls-csomagpont",
      "gls-elore-utalas",
      "gls-sk-home",
      "gls-utanvet",
      "posta",
      "szemelyes",
    ]);

    const huDeliveryDays = await run(
      server.admin,
      `query { shippingMethods { items { code customFields { estimatedDeliveryDaysMin estimatedDeliveryDaysMax } } } }`,
      {},
      ShippingMethodDeliveryDaysSchema
    );

    let eurDeliveryDays: z.output<typeof ShippingMethodDeliveryDaysSchema>;
    server.admin.setChannelToken(STOREFRONTS.eur.channel.token);

    try {
      eurDeliveryDays = await run(
        server.admin,
        `query { shippingMethods { items { code customFields { estimatedDeliveryDaysMin estimatedDeliveryDaysMax } } } }`,
        {},
        ShippingMethodDeliveryDaysSchema
      );
    } finally {
      server.admin.setChannelToken(STOREFRONTS.hu.channel.token);
    }

    const deliveryDaysByCode = Object.fromEntries(
      [...huDeliveryDays.shippingMethods.items, ...eurDeliveryDays.shippingMethods.items].map(
        (method) => [
          method.code,
          [
            method.customFields.estimatedDeliveryDaysMin,
            method.customFields.estimatedDeliveryDaysMax,
          ],
        ]
      )
    );

    expect(deliveryDaysByCode).toEqual({
      "gls-csomagpont": [1, 2],
      "gls-elore-utalas": [1, 2],
      "gls-sk-home": [1, 2],
      "gls-utanvet": [1, 2],
      posta: [3, 7],
      szemelyes: [null, null],
    });
    expect(defaultChannelRow.promotions).toHaveLength(1);

    expect(eurChannel.defaultCurrencyCode).toBe(CurrencyCode.EUR);
    expect(eurChannel.availableCurrencyCodes).toEqual([CurrencyCode.EUR]);
    expect(eurChannel.availableLanguageCodes).toEqual(["hu", "en", "sk"]);
    expect(eurChannel.pricesIncludeTax).toBe(false);
    expect(eurChannel.defaultTaxZone.name).toBe("babasarok-eur");
    expect(eurChannel.defaultShippingZone.name).toBe("babasarok-eur");
    expect(eurChannel.sellerId).toBe(defaultChannelRow.sellerId);
    expect(eurChannel.paymentMethods.map((method) => method.code)).toEqual(["barion"]);
    expect(eurChannel.shippingMethods.map((method) => method.code)).toEqual(["gls-sk-home"]);
    expect(eurChannel.promotions).toHaveLength(0);
    // Stock is shared across storefronts (ADR 0022 decision 7): the EUR
    // channel holds the default channel's stock locations, so a tracked
    // variant's saleable stock is the same figure in both.
    expect(eurChannel.stockLocations.map((location) => location.id).toSorted()).toEqual(
      defaultChannelRow.stockLocations.map((location) => location.id).toSorted()
    );

    const channelVatMode = await run(
      server.admin,
      `query { channels(options: { filter: { code: { eq: "eur" } } }) { items { customFields { vatMode } } } }`,
      {},
      ChannelVatModeSchema
    );

    expect(channelVatMode.channels.items).toEqual([{ customFields: { vatMode: "aam" } }]);

    const slovakia = await connection
      .getRepository(adminCtx, Country)
      .findOne({ where: { code: "SK" }, relations: { translations: true } });
    const eurZone = await connection
      .getRepository(adminCtx, Zone)
      .findOne({ where: { name: "babasarok-eur" }, relations: { members: true } });

    expect(slovakia?.enabled).toBe(true);
    expect(slovakia?.translations.map((translation) => translation.name).toSorted()).toEqual([
      "Slovakia",
      "Slovensko",
      "Szlovákia",
    ]);
    expect(eurZone).not.toBeNull();

    if (eurZone === null) {
      throw new Error("The EUR channel zone must exist after bootstrap");
    }

    expect(eurZone.members.map((member) => member.code)).toEqual(["SK"]);

    const slovakRate = await connection
      .getRepository(adminCtx, TaxRate)
      .findOne({ where: { zoneId: eurZone.id } });
    const hungarianRate = await connection
      .getRepository(adminCtx, TaxRate)
      .findOne({ where: { zoneId: defaultChannelRow.defaultTaxZone.id } });

    expect(slovakRate).toMatchObject({ value: 0, enabled: true });
    expect(hungarianRate).toMatchObject({ value: 0, enabled: true });

    const eurCtx = await requestContextService.create({
      apiType: "shop",
      channelOrToken: eurChannel,
    });
    const order = await orderService.create(eurCtx);
    const eligibleWithoutAddress = await orderService.getEligibleShippingMethods(eurCtx, order.id);

    expect(eligibleWithoutAddress.map((method) => method.code)).not.toContain("gls-sk-home");

    await orderService.setShippingAddress(eurCtx, order.id, addressFor("SK"));

    const eligibleInSlovakia = await orderService.getEligibleShippingMethods(eurCtx, order.id);

    expect(eligibleInSlovakia.map((method) => method.code)).toContain("gls-sk-home");

    await orderService.setShippingAddress(eurCtx, order.id, addressFor("HU"));

    const eligibleInHungary = await orderService.getEligibleShippingMethods(eurCtx, order.id);

    expect(eligibleInHungary.map((method) => method.code)).not.toContain("gls-sk-home");
  });
});

describe("HU storefront bootstrap", () => {
  it("gets the buyer languages from the boot seed when it was migrated without one", async () => {
    const connection = server.app.get(TransactionalConnection);
    const requestContextService = server.app.get(RequestContextService);
    const adminCtx = await requestContextService.create({ apiType: "admin" });
    const channelRepo = connection.getRepository(adminCtx, Channel);

    await channelRepo.update(
      { code: STOREFRONTS.hu.channel.code },
      { availableLanguageCodes: [LanguageCode.hu, LanguageCode.en] }
    );

    await server.app.get(ChannelSetupPlugin).onApplicationBootstrap();

    const huChannel = await channelRepo.findOne({
      where: { code: STOREFRONTS.hu.channel.code },
    });

    expect(huChannel?.availableLanguageCodes).toEqual(expect.arrayContaining(["hu", "en", "sk"]));
  });
});

function addressFor(countryCode: string): CreateAddressInput {
  return {
    countryCode,
    streetLine1: "Test Street 1",
    city: "Test City",
    postalCode: "12345",
  };
}
