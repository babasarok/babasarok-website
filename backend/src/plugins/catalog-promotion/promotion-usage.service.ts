import { Injectable } from "@nestjs/common";
import { OrderType } from "@vendure/common/lib/generated-types";
import {
  type ID,
  Order,
  Promotion,
  type RequestContext,
  TransactionalConnection,
} from "@vendure/core";
import { type PromotionUsageSummary, summarizePromotionUsage } from "./promotion-usage";

@Injectable()
export class PromotionUsageService {
  constructor(private readonly connection: TransactionalConnection) {}

  async getUsageCount(ctx: RequestContext, promotionId: ID): Promise<number> {
    return this.connection
      .getRepository(ctx, Order)
      .createQueryBuilder("order")
      .innerJoin("order.promotions", "promotion", "promotion.id = :promotionId", {
        promotionId,
      })
      .where("order.active = :active", { active: false })
      .andWhere("order.state != :cancelledState", { cancelledState: "Cancelled" })
      .andWhere("order.state != :draftState", { draftState: "Draft" })
      .andWhere("order.type != :sellerType", { sellerType: OrderType.Seller })
      .getCount();
  }

  async getPromotionUsage(
    ctx: RequestContext,
    promotionId: ID
  ): Promise<PromotionUsageSummary | null> {
    const promotion = await this.connection.getRepository(ctx, Promotion).findOne({
      where: { id: promotionId },
    });

    if (!promotion) {
      return null;
    }

    const orders = await this.connection
      .getRepository(ctx, Order)
      .createQueryBuilder("order")
      .innerJoin("order.promotions", "promotion", "promotion.id = :promotionId", {
        promotionId,
      })
      .leftJoinAndSelect("order.customer", "customer")
      .where("order.active = :active", { active: false })
      .andWhere("order.state != :draftState", { draftState: "Draft" })
      .andWhere("order.type != :sellerType", { sellerType: OrderType.Seller })
      .orderBy("order.orderPlacedAt", "DESC", "NULLS LAST")
      .addOrderBy("order.createdAt", "DESC")
      .getMany();

    return summarizePromotionUsage(orders, promotion.usageLimit);
  }
}
