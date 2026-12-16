import { Inject, Injectable, type OnApplicationBootstrap } from "@nestjs/common";
import {
  ChannelService,
  EventBus,
  JobQueue,
  JobQueueService,
  Logger,
  Order,
  OrderStateTransitionEvent,
  RequestContext,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import { z } from "zod";
import {
  META_CAPI_CLIENT,
  META_CAPI_CONFIG,
  MetaCapiError,
  type MetaCapiClient,
} from "./meta-capi-client";
import { metaTargetForDomain, type MetaCapiConfig } from "./meta-capi-config";
import { evaluatePurchaseSend } from "./purchase-payload";

const LOG_CTX = "MetaCapiService";
const PURCHASE_QUEUE_NAME = "meta-capi-purchase";

const PurchaseJobDataSchema = z.object({
  orderCode: z.string().min(1),
});

type PurchaseJobData = z.infer<typeof PurchaseJobDataSchema>;

@Injectable()
export class MetaCapiService implements OnApplicationBootstrap {
  private purchaseQueue?: JobQueue<PurchaseJobData>;

  constructor(
    private readonly eventBus: EventBus,
    private readonly jobQueueService: JobQueueService,
    private readonly connection: TransactionalConnection,
    private readonly channelService: ChannelService,
    private readonly requestContextService: RequestContextService,
    @Inject(META_CAPI_CLIENT) private readonly client: MetaCapiClient,
    @Inject(META_CAPI_CONFIG) private readonly config: MetaCapiConfig
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.purchaseQueue = await this.jobQueueService.createQueue({
      name: PURCHASE_QUEUE_NAME,
      process: async (job) => {
        const data = PurchaseJobDataSchema.parse(job.data);

        await this.sendPurchaseForOrder(data.orderCode);
      },
    });

    this.eventBus.ofType(OrderStateTransitionEvent).subscribe((event) => {
      this.handleTransition(event);
    });
  }

  handleTransition(event: OrderStateTransitionEvent): void {
    if (this.config.mode === "disabled") {
      return;
    }

    if (event.fromState !== "AddingItems" || event.toState !== "ArrangingPayment") {
      return;
    }

    void this.enqueuePurchase(event.order.code);
  }

  private async enqueuePurchase(orderCode: string): Promise<void> {
    if (!this.purchaseQueue) {
      Logger.warn(`Purchase queue not initialized yet; skipping ${orderCode}`, LOG_CTX);
      return;
    }

    try {
      await this.purchaseQueue.add({ orderCode }, { retries: 3 });
    } catch (error) {
      Logger.error(
        `Failed to enqueue Meta CAPI Purchase for ${orderCode}: ${error instanceof Error ? error.message : String(error)}`,
        LOG_CTX
      );
    }
  }

  private async jobContext(): Promise<RequestContext> {
    const channel = await this.channelService.getDefaultChannel();

    return this.requestContextService.create({ apiType: "admin", channelOrToken: channel });
  }

  async sendPurchaseForOrder(orderCode: string): Promise<void> {
    const ctx = await this.jobContext();
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode },
      relations: {
        customer: true,
        lines: { productVariant: true },
        shippingLines: true,
        surcharges: true,
      },
    });

    if (!order) {
      Logger.warn(`Order ${orderCode} not found when sending Meta CAPI Purchase`, LOG_CTX);
      return;
    }

    const target = metaTargetForDomain(this.config, order.customFields.originDomain);

    if (!target) {
      return;
    }

    const eventTimestamp = order.orderPlacedAt ?? order.updatedAt;
    const evaluation = evaluatePurchaseSend({
      orderCode: order.code,
      currencyCode: order.currencyCode,
      totalWithTax: order.totalWithTax,
      eventTimeSeconds: Math.floor(eventTimestamp.getTime() / 1000),
      originDomain: order.customFields.originDomain,
      customerEmail: order.customer?.emailAddress,
      metaFbp: order.customFields.metaFbp,
      metaFbc: order.customFields.metaFbc,
      metaUserAgent: order.customFields.metaUserAgent,
      lines: order.lines.map((line) => ({
        productVariantId: String(line.productVariant.id),
        quantity: line.quantity,
        proratedUnitPriceWithTax: line.proratedUnitPriceWithTax,
      })),
    });

    if (!evaluation.send) {
      return;
    }

    try {
      await this.client.sendEvents({
        pixelId: target.pixelId,
        accessToken: target.accessToken,
        testEventCode: target.testEventCode,
        events: [evaluation.event],
      });
    } catch (error) {
      if (error instanceof MetaCapiError && !error.isRetryable()) {
        if (error.failure.kind === "invalidToken") {
          Logger.error(
            `Meta CAPI access token rejected for order ${orderCode} (pixel ${target.pixelId}) — regenerate token in Events Manager: ${error.message}`,
            LOG_CTX
          );
          return;
        }

        Logger.error(
          `Meta CAPI rejected Purchase for order ${orderCode}: ${error.message}`,
          LOG_CTX
        );
        return;
      }

      throw error;
    }
  }
}
