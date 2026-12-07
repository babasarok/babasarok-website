import { Injectable, OnModuleInit, type Type } from "@nestjs/common";
import {
  ChannelService,
  EventBus,
  PaymentMethod,
  PaymentMethodEvent,
  Promotion,
  PromotionEvent,
  ShippingMethod,
  ShippingMethodEvent,
  type ChannelAware,
  type VendureEntity,
} from "@vendure/core";

type ChannelScopedCreation = PromotionEvent | ShippingMethodEvent | PaymentMethodEvent;

/**
 * A promotion, shipping method or payment method created in a storefront
 * channel never reaches the default channel — the HU storefront — that Vendure
 * also assigns every new entity to (ADR 0022 decision 13).
 */
@Injectable()
export class StorefrontScopeService implements OnModuleInit {
  constructor(
    private eventBus: EventBus,
    private channelService: ChannelService
  ) {}

  onModuleInit(): void {
    this.eventBus.registerBlockingEventHandler({
      event: PromotionEvent,
      id: "storefront-scope-promotion",
      handler: (event) => this.keepInCreatingChannel(event, Promotion),
    });
    this.eventBus.registerBlockingEventHandler({
      event: ShippingMethodEvent,
      id: "storefront-scope-shipping-method",
      handler: (event) => this.keepInCreatingChannel(event, ShippingMethod),
    });
    this.eventBus.registerBlockingEventHandler({
      event: PaymentMethodEvent,
      id: "storefront-scope-payment-method",
      handler: (event) => this.keepInCreatingChannel(event, PaymentMethod),
    });
  }

  private async keepInCreatingChannel(
    event: ChannelScopedCreation,
    entityType: Type<ChannelAware & VendureEntity>
  ): Promise<void> {
    if (event.type !== "created") {
      return;
    }

    const defaultChannel = await this.channelService.getDefaultChannel(event.ctx);

    if (String(event.ctx.channelId) === String(defaultChannel.id)) {
      return;
    }

    await this.channelService.removeFromChannels(event.ctx, entityType, event.entity.id, [
      defaultChannel.id,
    ]);
  }
}
