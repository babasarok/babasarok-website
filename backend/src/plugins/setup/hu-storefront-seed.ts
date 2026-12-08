import { Channel, CurrencyCode, Logger } from "@vendure/core";
import type { ChannelService, RequestContext, TransactionalConnection } from "@vendure/core";
import { STOREFRONTS } from "../../shared/storefront";
import { BARION_PAYMENT_METHOD_CODE } from "../barion/barion-shared";
import { assignPaymentMethod, shareDefaultStockLocations } from "./channel-membership-seed";
import { withSetupSeedLock } from "./seed-lock";

/**
 * The HU storefront's own channel (ADR 0025) with Barion and the shared stock
 * locations. A fresh database gets the channel here, from the default
 * channel's settings; an existing one from the hu-storefront-channel
 * migration. Kept on HUF, gross prices and its committed token; owner-edited
 * settings are never overwritten.
 */
export async function seedHuStorefront(
  ctx: RequestContext,
  defaultChannel: Channel,
  connection: TransactionalConnection,
  channelService: ChannelService
): Promise<Channel> {
  return withSetupSeedLock(connection, async () => {
    const channel = await ensureHuChannel(ctx, defaultChannel, connection, channelService);

    await assignPaymentMethod(
      ctx,
      connection,
      channelService,
      BARION_PAYMENT_METHOD_CODE,
      channel.id
    );
    await shareDefaultStockLocations(
      ctx,
      connection,
      channelService,
      defaultChannel.id,
      channel.id
    );

    return channel;
  });
}

async function ensureHuChannel(
  ctx: RequestContext,
  defaultChannel: Channel,
  connection: TransactionalConnection,
  channelService: ChannelService
): Promise<Channel> {
  if (defaultChannel.sellerId === undefined) {
    throw new Error("The default channel has no seller; the HU storefront cannot be provisioned");
  }

  const { code, token } = STOREFRONTS.hu.channel;
  const existing = await connection.getRepository(ctx, Channel).findOne({
    where: { code },
    relations: { defaultShippingZone: true, defaultTaxZone: true },
  });

  if (existing === null) {
    const created = await channelService.create(ctx, {
      code,
      token,
      defaultLanguageCode: defaultChannel.defaultLanguageCode,
      availableLanguageCodes: defaultChannel.availableLanguageCodes,
      pricesIncludeTax: true,
      defaultCurrencyCode: CurrencyCode.HUF,
      availableCurrencyCodes: [CurrencyCode.HUF],
      defaultTaxZoneId: defaultChannel.defaultTaxZone.id,
      defaultShippingZoneId: defaultChannel.defaultShippingZone.id,
      sellerId: defaultChannel.sellerId,
      customFields: {
        vatMode: defaultChannel.customFields.vatMode,
        configuratorProductionDays: defaultChannel.customFields.configuratorProductionDays,
        readyMadeProductionDays: defaultChannel.customFields.readyMadeProductionDays,
        transferBeneficiary: defaultChannel.customFields.transferBeneficiary,
        transferAccountNumber: defaultChannel.customFields.transferAccountNumber,
        transferIban: defaultChannel.customFields.transferIban,
        transferSwift: defaultChannel.customFields.transferSwift,
      },
    });

    if ("errorCode" in created) {
      throw new Error(created.message);
    }

    Logger.info("The HU storefront channel was created", "ChannelSetupPlugin");
    return created;
  }

  if (
    existing.token === token &&
    existing.pricesIncludeTax &&
    existing.defaultCurrencyCode === CurrencyCode.HUF &&
    existing.availableCurrencyCodes.length === 1 &&
    existing.availableCurrencyCodes[0] === CurrencyCode.HUF
  ) {
    return existing;
  }

  const updated = await channelService.update(ctx, {
    id: existing.id,
    token,
    pricesIncludeTax: true,
    defaultCurrencyCode: CurrencyCode.HUF,
    availableCurrencyCodes: [CurrencyCode.HUF],
  });

  if ("errorCode" in updated) {
    throw new Error(updated.message);
  }

  return updated;
}
