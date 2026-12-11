import { Args, Mutation, Resolver } from "@nestjs/graphql";
import { unique } from "@vendure/common/lib/unique";
import {
  ActiveOrderService,
  Allow,
  Ctx,
  EntityHydrator,
  Order,
  OrderService,
  Permission,
  Relations,
  Transaction,
  type RelationPaths,
  type RequestContext,
} from "@vendure/core";
import gql from "graphql-tag";
import { STOREFRONT_DELIVERY_COUNTRIES, STOREFRONTS } from "../../shared/storefront";
import type { GlsDeliveryPoint } from "./gls-client";
import { GlsDeliveryPointsService } from "./gls-delivery-points.service";
import { isSelectablePickupPoint, pickupPointSnapshot } from "./gls-pickup-point";

export const glsPickupPointShopSchema = gql`
  enum SetPickupPointRefusalReason {
    "The caller has no active order."
    NO_ACTIVE_ORDER
    "The order's selected shipping method does not deliver to a pick-up point."
    NO_PICKUP_POINT_METHOD
    "The order has no GLS-served delivery country to pick a point from."
    UNKNOWN_DELIVERY_COUNTRY
    "The point id is not in the delivery country's GLS pick-up point list."
    UNKNOWN_POINT
  }

  type SetPickupPointRefusal {
    reason: SetPickupPointRefusalReason!
  }

  type SetPickupPointResult {
    "The order carrying the stored point, null when the point was refused."
    order: Order
    "Why the point was not stored, null when it was stored."
    refusal: SetPickupPointRefusal
  }

  extend type Mutation {
    "Stores the buyer's chosen GLS pick-up point on the active order, for the shipping methods that deliver to a point."
    setOrderPickupPoint(pointId: String!): SetPickupPointResult!
  }
`;

type SetPickupPointRefusalReason =
  "NO_ACTIVE_ORDER" | "NO_PICKUP_POINT_METHOD" | "UNKNOWN_DELIVERY_COUNTRY" | "UNKNOWN_POINT";

type SetPickupPointRefusal = { reason: SetPickupPointRefusalReason };

type SetPickupPointOutcome =
  { order: Order; refusal: null } | { order: null; refusal: SetPickupPointRefusal };

function refused(reason: SetPickupPointRefusalReason): SetPickupPointOutcome {
  return { order: null, refusal: { reason } };
}

const DELIVERY_COUNTRIES_BY_CHANNEL_TOKEN = new Map<string, readonly string[]>(
  Object.values(STOREFRONTS).map((storefront) => [
    storefront.channel.token,
    storefront.deliveryCountries,
  ])
);

function deliveryCountryOf(ctx: RequestContext, order: Order): string | undefined {
  const saved = order.shippingAddress.countryCode?.toUpperCase();

  if (saved !== undefined && STOREFRONT_DELIVERY_COUNTRIES.includes(saved)) {
    return saved;
  }

  return DELIVERY_COUNTRIES_BY_CHANNEL_TOKEN.get(ctx.channel.token)?.at(0);
}

function storedPointOf(points: GlsDeliveryPoint[], pointId: string): GlsDeliveryPoint | undefined {
  return points.find((point) => point.id === pointId && isSelectablePickupPoint(point));
}

@Resolver()
export class GlsPickupPointResolver {
  constructor(
    private readonly activeOrderService: ActiveOrderService,
    private readonly entityHydrator: EntityHydrator,
    private readonly orderService: OrderService,
    private readonly deliveryPoints: GlsDeliveryPointsService
  ) {}

  @Mutation()
  @Transaction()
  @Allow(Permission.Owner)
  async setOrderPickupPoint(
    @Ctx() ctx: RequestContext,
    @Relations({ entity: Order, omit: ["aggregateOrder", "sellerOrders"] })
    relations: RelationPaths<Order>,
    @Args("pointId") pointId: string
  ): Promise<SetPickupPointOutcome> {
    if (!ctx.authorizedAsOwnerOnly) {
      return refused("NO_ACTIVE_ORDER");
    }

    const order = await this.activeOrderService.getActiveOrder(ctx, {});

    if (order === undefined) {
      return refused("NO_ACTIVE_ORDER");
    }

    await this.entityHydrator.hydrate(ctx, order, {
      relations: ["shippingLines", "shippingLines.shippingMethod"],
    });

    const shippingMethod = order.shippingLines.at(0)?.shippingMethod;

    if (shippingMethod?.customFields.requiresPickupPoint !== true) {
      return refused("NO_PICKUP_POINT_METHOD");
    }

    const countryCode = deliveryCountryOf(ctx, order);

    if (countryCode === undefined) {
      return refused("UNKNOWN_DELIVERY_COUNTRY");
    }

    // The point only belongs to point orders: the stored snapshot is never
    // cleared when the buyer changes to a method that needs no point — the
    // gate and later consumers trust it only while the selected method
    // requires one, the same way the site hides the picker for those methods.
    const stored = storedPointOf(await this.deliveryPoints.points(countryCode), pointId);

    if (stored === undefined) {
      return refused("UNKNOWN_POINT");
    }

    await this.orderService.updateCustomFields(ctx, order.id, {
      pickupPoint: pickupPointSnapshot(stored),
    });

    const updated = await this.orderService.findOne(
      ctx,
      order.id,
      unique([
        ...relations,
        "customer",
        "shippingLines",
        "shippingLines.shippingMethod",
        "lines",
        "lines.productVariant.product.featuredAsset",
        "promotions",
      ])
    );

    if (updated === undefined) {
      throw new Error(`The order ${order.code} vanished while storing its pickup point.`);
    }

    return { order: updated, refusal: null };
  }
}
