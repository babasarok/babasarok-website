import { Args, Parent, Query, ResolveField, Resolver } from "@nestjs/graphql";
import { Allow, Ctx, type ID, Permission, Promotion, type RequestContext } from "@vendure/core";
import type { PromotionUsageSummary } from "./promotion-usage";
import { PromotionUsageService } from "./promotion-usage.service";

@Resolver()
export class AdminPromotionUsageResolver {
  constructor(private readonly promotionUsageService: PromotionUsageService) {}

  @Query()
  @Allow(Permission.ReadPromotion, Permission.ReadOrder)
  async promotionUsage(
    @Ctx() ctx: RequestContext,
    @Args("promotionId") promotionId: ID
  ): Promise<PromotionUsageSummary | null> {
    return this.promotionUsageService.getPromotionUsage(ctx, promotionId);
  }
}

@Resolver("Promotion")
export class AdminPromotionFieldResolver {
  constructor(private readonly promotionUsageService: PromotionUsageService) {}

  @ResolveField()
  @Allow(Permission.ReadPromotion)
  async usageCount(@Ctx() ctx: RequestContext, @Parent() promotion: Promotion): Promise<number> {
    return this.promotionUsageService.getUsageCount(ctx, promotion.id);
  }
}
