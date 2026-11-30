import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import {
  EventBus,
  FulfillmentStateTransitionEvent,
  LanguageCode,
  Order,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import { orderLanguage, type MessageLanguage } from "../../shared/messages";
import { GLS_HANDLER_CODE } from "./gls-label-request";
import { GlsParcel } from "./gls-parcel.entity";
import { GlsParcelShippedEvent } from "./gls-shipped-event";

const LOG_CONTEXT = "GlsShippedRelay";

/** The request context's language for the order's language. */
function requestLanguage(language: MessageLanguage): LanguageCode {
  if (language === "en") {
    return LanguageCode.en;
  }

  return LanguageCode.hu;
}

/**
 * Relays a GLS fulfillment's `Shipped` transition into the buyer's
 * shipped-email event with a context rebuilt at the order's language: the
 * transition's own context is the owner's or the worker's (Hungarian), and
 * the email plugin renders the body template in the context's language.
 *
 * Nest calls the bootstrap hook of a provider once, so the subscription is
 * the hook itself — no explicit wiring (a second subscription would email
 * the buyer twice).
 */
@Injectable()
export class GlsShippedRelayService implements OnApplicationBootstrap {
  constructor(
    private eventBus: EventBus,
    private connection: TransactionalConnection,
    private requestContextService: RequestContextService
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.ofType(FulfillmentStateTransitionEvent).subscribe((event) => {
      void this.relay(event);
    });
  }

  private async relay(event: FulfillmentStateTransitionEvent): Promise<void> {
    if (event.toState !== "Shipped" || event.fulfillment.handlerCode !== GLS_HANDLER_CODE) {
      return;
    }

    try {
      await this.publish(event);
    } catch (error: unknown) {
      Logger.error(
        `A(z) ${event.fulfillment.trackingCode} GLS-csomag „úton van” értesítője nem ment ki: ` +
          (error instanceof Error ? error.message : String(error)),
        LOG_CONTEXT
      );
    }
  }

  private async publish(event: FulfillmentStateTransitionEvent): Promise<void> {
    const parcel = await this.connection
      .getRepository(event.ctx, GlsParcel)
      .findOne({ where: { parcelNumber: event.fulfillment.trackingCode } });

    if (!parcel) {
      throw new Error(
        `A(z) ${event.fulfillment.trackingCode} csomagszámhoz nem tartozik GLS-csomag — a „csomagod úton van” e-mail kimaradt`
      );
    }

    const order = await this.connection.getRepository(event.ctx, Order).findOne({
      where: { id: parcel.orderId },
    });

    if (!order) {
      throw new Error(
        `A(z) ${parcel.parcelNumber} csomag rendelése (azonosító: ${parcel.orderId}) nem található`
      );
    }

    const ctx = await this.requestContextService.create({
      apiType: event.ctx.apiType,
      channelOrToken: event.ctx.channel,
      languageCode: requestLanguage(orderLanguage(order)),
    });

    await this.eventBus.publish(
      new GlsParcelShippedEvent(ctx, String(order.id), order.code, parcel.parcelNumber)
    );
  }
}
