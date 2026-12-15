import { Query, Resolver } from "@nestjs/graphql";
import {
  Allow,
  Ctx,
  Permission,
  Promotion,
  PromotionService,
  RequestContext,
  TransactionalConnection,
  TranslatorService,
} from "@vendure/core";
import { projectCatalogPromotions, type CatalogPromotionProjection } from "./catalog-promotion";

@Resolver()
export class ShopCatalogPromotionResolver {
  constructor(
    private connection: TransactionalConnection,
    private translator: TranslatorService,
    private promotionService: PromotionService
  ) {}

  @Query()
  @Allow(Permission.Public)
  async catalogPromotions(@Ctx() ctx: RequestContext): Promise<CatalogPromotionProjection[]> {
    const rows = await this.connection.getRepository(ctx, Promotion).find({
      relations: { channels: true, translations: true },
    });

    const exhaustedIds = await this.promotionService.getExhaustedPromotionIds(ctx, rows);

    const candidates = rows.map((row) => {
      const translated = this.translator.translate(row, ctx);

      return {
        id: row.id,
        name: translated.name,
        enabled: row.enabled,
        deletedAt: row.deletedAt,
        couponCode: row.couponCode,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        exhausted: exhaustedIds.has(String(row.id)),
        channelIds: row.channels.map((channel) => channel.id),
        conditions: row.conditions,
        actions: row.actions,
      };
    });

    return projectCatalogPromotions(candidates, ctx.channelId, new Date());
  }
}
