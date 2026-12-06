/**
 * Seam: the Barion reconciliation sweep (ADR 0021 §5) — the safety net over
 * the callback path. A Processing row whose callback never arrives is walked
 * by the scheduled task's service method: one fresh PaymentState re-query per
 * stalled row through the fake gateway, and the same convergence the callback
 * job runs. The in-process fake receives the gateway state; the sweep runs
 * with the same admin context the task builds (the cron firing is Vendure's;
 * the wiring itself is asserted at the bottom): a Succeeded verdict settles
 * the stranded order, a Canceled one marks the row Failed without recording,
 * a payment inside the age threshold is left alone, and a second sweep never
 * records twice.
 */
import { ChannelService, DefaultSchedulerPlugin, RequestContextService } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { barionReconcileTask } from "../dist/plugins/barion/barion-reconcile-task";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { BarionService } from "../dist/plugins/barion/barion.service";
import { config } from "../dist/vendure-config";
import { paymentsOf, placedOrder, startIntent, statusFor } from "./barion-flow";
import { seedCatalog } from "./fixtures";
import { startServer, type IntegrationServer } from "./harness";

let server: IntegrationServer;
let barion: FakeBarionClient;

/** The same context the scheduled task builds for its execute function. */
async function sweep(olderThan: Date): Promise<void> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(BarionService).sweepStalledPayments(ctx, olderThan);
}

async function orderState(code: string): Promise<string> {
  return (await paymentsOf(server, code)).state;
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);

  const client: unknown = server.app.get(BARION_CLIENT);

  if (!(client instanceof FakeBarionClient)) {
    throw new TypeError("the integration suite must run against the in-process fake Barion");
  }

  barion = client;
});

afterAll(async () => {
  await server.stop();
});

describe("Barion reconciliation sweep", () => {
  it("settles a stranded Succeeded payment whose callback never arrived", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Succeeded", [
      {
        transactionId: "tx-sweep",
        posTransactionId: "pos-tx-sweep",
        total: order.totalWithTax,
        type: "CardPayment",
        status: "Succeeded",
      },
    ]);

    expect(await statusFor(shopper, order.code)).toEqual({
      paymentId: intent.paymentId,
      status: "Processing",
      currencyCode: "HUF",
    });

    await sweep(new Date());

    const settled = await paymentsOf(server, order.code);

    expect(settled.state).toBe("PaymentSettled");
    expect(settled.payments).toEqual([
      {
        method: "barion",
        amount: order.totalWithTax,
        state: "Settled",
        transactionId: intent.paymentId,
        metadata: {
          role: "full",
          barionPaymentId: intent.paymentId,
          amount: order.totalWithTax,
          currencyCode: "HUF",
          barionStatus: "Succeeded",
        },
      },
    ]);
    expect(await statusFor(shopper, order.code)).toEqual({
      paymentId: intent.paymentId,
      status: "Succeeded",
      currencyCode: "HUF",
    });
  });

  it("leaves a payment inside the age threshold alone", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Succeeded");

    await sweep(new Date(Date.now() - 60_000));

    expect(await orderState(order.code)).toBe("ArrangingPayment");
    expect((await paymentsOf(server, order.code)).payments).toEqual([]);
    expect(await statusFor(shopper, order.code)).toEqual({
      paymentId: intent.paymentId,
      status: "Processing",
      currencyCode: "HUF",
    });
  });

  it("marks a gateway-cancelled verdict Failed without recording a payment", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Canceled");

    await sweep(new Date());

    expect(await statusFor(shopper, order.code)).toEqual({
      paymentId: intent.paymentId,
      status: "Failed",
      currencyCode: "HUF",
    });
    expect(await orderState(order.code)).toBe("ArrangingPayment");
    expect((await paymentsOf(server, order.code)).payments).toEqual([]);
  });

  it("never records twice: a second sweep over a converged payment is a no-op", async () => {
    const { shopper, order } = await placedOrder(server);
    const intent = await startIntent(shopper, order.code);

    barion.setStatus(intent.paymentId, "Succeeded");
    await sweep(new Date());
    await sweep(new Date());

    expect((await paymentsOf(server, order.code)).payments).toHaveLength(1);
  });

  it("sweeps through a run with no stalled Barion payments at all", async () => {
    await expect(sweep(new Date())).resolves.toBeUndefined();
  });
});

describe("barionReconcileTask wiring", () => {
  it("is registered on the scheduler, which runs tasks in the worker, every 5 minutes", () => {
    expect(config.schedulerOptions?.tasks).toContain(barionReconcileTask);
    expect(config.plugins).toContain(DefaultSchedulerPlugin);
    expect(barionReconcileTask.options.schedule).toBe("*/5 * * * *");
  });
});
