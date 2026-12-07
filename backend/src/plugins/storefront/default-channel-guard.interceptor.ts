import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  Channel,
  ChannelService,
  idsAreEqual,
  internal_getRequestContext,
  ProductVariantPrice,
  RequestContext,
  TransactionalConnection,
  UserInputError,
} from "@vendure/core";
import type { Observable } from "rxjs";
import { In } from "typeorm";
import { z } from "zod";
import { isRestContext } from "../../shared/rest-guard";
import {
  changesStorefrontSettings,
  changesVariantPrices,
  DEFAULT_CHANNEL_PRICE_REFUSAL,
  DEFAULT_CHANNEL_SETTINGS_REFUSAL,
  defaultChannelRefusal,
  DuplicateEntityArgsSchema,
  UpdateChannelArgsSchema,
  UpdateVariantArgsSchema,
  UpdateVariantsArgsSchema,
  type ChannelSettingsInput,
  type VariantPriceInput,
} from "./default-channel";
import { storefrontForRequestContext } from "./storefront-context";

const ROOT_OPERATIONS = new Set(["Query", "Mutation"]);

@Injectable()
export class DefaultChannelGuardInterceptor implements NestInterceptor {
  constructor(
    private connection: TransactionalConnection,
    private channelService: ChannelService
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info === undefined || !ROOT_OPERATIONS.has(info.parentType.name)) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const storefront = storefrontForRequestContext(ctx);
    const refusal = defaultChannelRefusal({
      apiType: ctx.apiType,
      operation: info.parentType.name,
      fieldName: info.fieldName,
      storefront,
      duplicatedEntityName:
        info.fieldName === "duplicateEntity"
          ? DuplicateEntityArgsSchema.parse(gqlContext.getArgs()).input.entityName
          : null,
    });

    if (refusal !== undefined) {
      throw new UserInputError(refusal);
    }

    if (ctx.apiType !== "admin" || info.parentType.name !== "Mutation") {
      return next.handle();
    }

    const args: unknown = gqlContext.getArgs();

    if (info.fieldName === "updateChannel") {
      await this.refuseDefaultChannelSettings(ctx, UpdateChannelArgsSchema.parse(args).input);
      return next.handle();
    }

    if (storefront !== null) {
      return next.handle();
    }

    if (info.fieldName === "updateProductVariant") {
      await this.refuseDefaultChannelPrices(ctx, [UpdateVariantArgsSchema.parse(args).input]);
      return next.handle();
    }

    if (info.fieldName === "updateProductVariants") {
      await this.refuseDefaultChannelPrices(ctx, UpdateVariantsArgsSchema.parse(args).input);
    }

    return next.handle();
  }

  private async refuseDefaultChannelPrices(
    ctx: RequestContext,
    inputs: readonly VariantPriceInput[]
  ): Promise<void> {
    const rows = await this.connection.getRepository(ctx, ProductVariantPrice).find({
      where: {
        channelId: ctx.channelId,
        variant: { id: In(inputs.map((input) => input.id)) },
      },
      relations: { variant: true },
    });
    const stored = rows.map((row) => ({
      variantId: String(row.variant.id),
      currencyCode: row.currencyCode,
      price: row.price,
    }));

    if (changesVariantPrices(inputs, stored, ctx.currencyCode)) {
      throw new UserInputError(DEFAULT_CHANNEL_PRICE_REFUSAL);
    }
  }

  private async refuseDefaultChannelSettings(
    ctx: RequestContext,
    input: ChannelSettingsInput
  ): Promise<void> {
    const defaultChannel = await this.channelService.getDefaultChannel(ctx);

    if (!idsAreEqual(defaultChannel.id, input.id)) {
      return;
    }

    const channel = await this.connection.getRepository(ctx, Channel).findOne({
      where: { id: defaultChannel.id },
      relations: { defaultTaxZone: true, defaultShippingZone: true },
    });

    if (channel === null) {
      return;
    }

    const stored = {
      availableCurrencyCodes: channel.availableCurrencyCodes,
      defaultCurrencyCode: channel.defaultCurrencyCode,
      pricesIncludeTax: channel.pricesIncludeTax,
      defaultTaxZoneId: zoneIdOf(channel.defaultTaxZone),
      defaultShippingZoneId: zoneIdOf(channel.defaultShippingZone),
      outOfStockThreshold: channel.outOfStockThreshold,
      trackInventory: channel.trackInventory,
      customFields: z
        .record(z.string(), z.unknown())
        .parse(Object.fromEntries(Object.entries(channel.customFields))),
    };

    if (changesStorefrontSettings(input, stored)) {
      throw new UserInputError(DEFAULT_CHANNEL_SETTINGS_REFUSAL);
    }
  }
}

function zoneIdOf(zone: { id: Channel["id"] } | null | undefined): string | null {
  if (zone === null || zone === undefined) {
    return null;
  }

  return String(zone.id);
}
