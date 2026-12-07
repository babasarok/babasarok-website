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
  OrderService,
  RequestContextService,
  TaxRate,
  TransactionalConnection,
  Zone,
} from "@vendure/core";
import { z } from "zod";
import { STOREFRONTS } from "../src/shared/storefront";
import { run, startServer, type IntegrationServer } from "./harness";

let server: IntegrationServer;

const ChannelVatModeSchema = z.object({
  channels: z.object({
    items: z.array(z.object({ customFields: z.object({ vatMode: z.string() }) })),
  }),
});

beforeAll(async () => {
  server = await startServer({ eurChannelToken: "integration-eur-channel-token" });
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
    const huChannel = await connection.getRepository(adminCtx, Channel).findOne({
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

    expect(huChannel).not.toBeNull();
    expect(eurChannel).not.toBeNull();

    if (huChannel === null || eurChannel === null) {
      throw new Error("The HU and EUR channels must exist after bootstrap");
    }

    expect(huChannel.defaultCurrencyCode).toBe(CurrencyCode.HUF);
    expect(huChannel.availableCurrencyCodes).toEqual([CurrencyCode.HUF]);
    expect(huChannel.availableLanguageCodes).toEqual(expect.arrayContaining(["hu", "en", "sk"]));
    expect(huChannel.pricesIncludeTax).toBe(true);
    expect(huChannel.defaultTaxZone.name).toBe("babasarok-default");
    expect(huChannel.defaultShippingZone.name).toBe("babasarok-default");
    expect(huChannel.shippingMethods.map((method) => method.code).toSorted()).toEqual([
      "gls-elore-utalas",
      "gls-utanvet",
      "szemelyes",
    ]);
    expect(huChannel.promotions).toHaveLength(1);

    expect(eurChannel.defaultCurrencyCode).toBe(CurrencyCode.EUR);
    expect(eurChannel.availableCurrencyCodes).toEqual([CurrencyCode.EUR]);
    expect(eurChannel.availableLanguageCodes).toEqual(["hu", "en", "sk"]);
    expect(eurChannel.pricesIncludeTax).toBe(false);
    expect(eurChannel.defaultTaxZone.name).toBe("babasarok-eur");
    expect(eurChannel.defaultShippingZone.name).toBe("babasarok-eur");
    expect(eurChannel.sellerId).toBe(huChannel.sellerId);
    expect(eurChannel.paymentMethods.map((method) => method.code)).toEqual(["barion"]);
    expect(eurChannel.shippingMethods.map((method) => method.code)).toEqual(["gls-sk-home"]);
    expect(eurChannel.promotions).toHaveLength(0);
    // Stock is shared across storefronts (ADR 0022 decision 7): the EUR
    // channel holds the default channel's stock locations, so a tracked
    // variant's saleable stock is the same figure in both.
    expect(eurChannel.stockLocations.map((location) => location.id).toSorted()).toEqual(
      huChannel.stockLocations.map((location) => location.id).toSorted()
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
      .findOne({ where: { zoneId: huChannel.defaultTaxZone.id } });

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

function addressFor(countryCode: string): CreateAddressInput {
  return {
    countryCode,
    streetLine1: "Test Street 1",
    city: "Test City",
    postalCode: "12345",
  };
}
