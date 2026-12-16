import { Inject, Injectable, OnApplicationBootstrap } from "@nestjs/common";
import {
  ChannelService,
  Logger,
  Order,
  ProcessContext,
  RequestContext,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import { setTimeout as sleep } from "node:timers/promises";
import { IssuedDocument } from "./issued-document.entity";
import { SZAMLAZZ_AGENT, SZAMLAZZ_CONFIG } from "./invoicing.service";
import type { SzamlazzAgent } from "./szamlazz-agent";
import type { SzamlazzConfig } from "./szamlazz-config";
import { SzamlazzPaymentsService } from "./szamlazz-payments.service";

const LOG_CONTEXT = "SzamlazzSweepService";

/**
 * Számlázz.hu has no list endpoint — our DB is the index. A handful of
 * orders per run, one query per order, no internal retries (the next run
 * covers a failure; the behavioral guidance bans loops).
 */
const ORDERS_PER_RUN = 10;

const QUERY_PACE_MS = 2000;

/**
 * The reconciliation sweep (ADR 0021 §5): the correctness mechanism behind
 * the IPN's fast path. It walks the payment-relevant orders (placed orders
 * with issued documents still waiting for money — `ArrangingPayment` and the
 * deficit state `ArrangingAdditionalPayment`), re-queries each order's newest
 * document by order number and converges through the shared
 * `applyDocumentState`. Triggers: the worker's startup (documents whose paid
 * state may have changed while we were down) and a low-frequency schedule.
 */
@Injectable()
export class SzamlazzSweepService implements OnApplicationBootstrap {
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly requestContextService: RequestContextService,
    private readonly channelService: ChannelService,
    private readonly processContext: ProcessContext,
    private readonly payments: SzamlazzPaymentsService,
    @Inject(SZAMLAZZ_AGENT) private readonly agent: SzamlazzAgent,
    @Inject(SZAMLAZZ_CONFIG) private readonly config: SzamlazzConfig
  ) {}

  /** The startup watermark check: the worker runs it once it comes up. */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.processContext.isWorker) {
      return;
    }

    const ctx = await this.context();

    await this.sweep(ctx).catch((error: unknown) => {
      Logger.error(
        `A Számlázz.hu induló egyeztetés meghiúsult: ${error instanceof Error ? error.message : String(error)}`,
        LOG_CONTEXT
      );
    });
  }

  async sweep(ctx: RequestContext): Promise<void> {
    const rows = await this.connection
      .getRepository(ctx, IssuedDocument)
      .find({ order: { issuedAt: "ASC" } });

    const orderCodes: string[] = [];

    for (const row of rows) {
      if (!orderCodes.includes(row.orderCode)) {
        orderCodes.push(row.orderCode);
      }
    }

    const candidates: Order[] = [];

    for (const code of orderCodes) {
      if (candidates.length >= ORDERS_PER_RUN) {
        break;
      }

      const order = await this.connection.getRepository(ctx, Order).findOne({
        where: { code },
        relations: { payments: true, shippingLines: { shippingMethod: true } },
      });

      if (
        order &&
        !order.active &&
        (order.state === "ArrangingPayment" || order.state === "ArrangingAdditionalPayment")
      ) {
        candidates.push(order);
      }
    }

    for (const [index, order] of candidates.entries()) {
      if (index > 0) {
        await sleep(QUERY_PACE_MS);
      }

      const fresh = await this.agent.queryDocument({
        agentKey: this.agentKey(),
        currencyCode: order.currencyCode,
        orderNumber: order.code,
      });

      if (!fresh.ok) {
        Logger.warn(
          `A(z) ${order.code} rendelés dokumentum-lekérdezése nem sikerült: ${fresh.message}`,
          LOG_CONTEXT
        );
        continue;
      }

      await this.payments.applyDocumentState(ctx, order.id, fresh.state);
    }
  }

  private agentKey(): string {
    return this.config.mode === "off" ? "" : this.config.agentKey;
  }

  private async context(): Promise<RequestContext> {
    const defaultChannel = await this.channelService.getDefaultChannel();

    return this.requestContextService.create({ apiType: "admin", channelOrToken: defaultChannel });
  }
}
