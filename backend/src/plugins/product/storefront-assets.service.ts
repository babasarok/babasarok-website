import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import {
  Asset,
  AssetEvent,
  Channel,
  ChannelService,
  ConfigService,
  EventBus,
  Logger,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import { AssetUsage } from "@vendure/core/dist/entity/asset/asset-usage";
import { In } from "typeorm";
import { storefrontChannelCode, storefrontCodes } from "./ready-made-storefront";
import { superadminContext } from "./system-context";

const LOG_CONTEXT = "StorefrontAssets";

/**
 * Every library asset belongs to every storefront channel (ADR 0025): the
 * shop API shows a product's photos only in the channels the asset is in,
 * and the owner uploads them in the default channel — also for products
 * already in a storefront.
 */
@Injectable()
export class StorefrontAssetService implements OnApplicationBootstrap {
  constructor(
    private connection: TransactionalConnection,
    private channelService: ChannelService,
    private requestContextService: RequestContextService,
    private configService: ConfigService,
    private eventBus: EventBus
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.ofType(AssetEvent).subscribe((event) => {
      void this.onAssetCreated(event);
    });
  }

  private async onAssetCreated(event: AssetEvent): Promise<void> {
    if (event.type !== "created" || event.entity.usage !== AssetUsage.LIBRARY) {
      return;
    }

    try {
      const ctx = await superadminContext({
        connection: this.connection,
        requestContextService: this.requestContextService,
        configService: this.configService,
      });
      const channels = await this.connection.getRepository(ctx, Channel).find({
        where: { code: In(storefrontCodes().map(storefrontChannelCode)) },
        select: { id: true },
      });

      await this.channelService.assignToChannels(
        ctx,
        Asset,
        event.entity.id,
        channels.map((channel) => channel.id)
      );
    } catch (error: unknown) {
      Logger.error(
        `A(z) ${event.entity.id} médiafájl áruház-csatornákhoz rendelése nem sikerült: ${
          error instanceof Error ? error.message : String(error)
        }`,
        LOG_CONTEXT
      );
    }
  }
}
