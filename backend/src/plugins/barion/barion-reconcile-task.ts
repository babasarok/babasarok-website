import { ScheduledTask } from "@vendure/core";
import { BarionService } from "./barion.service";

/** A Barion payment unresolved this long has lost its callback. */
const STALL_AFTER_MS = 10 * 60_000;

/** Runs in the worker process (DefaultSchedulerStrategy); the server ignores it. */
export const barionReconcileTask = new ScheduledTask({
  id: "barion-reconcile",
  description: "Barion callback nélkül rekedt fizetések egyeztetése 5 percenként",
  schedule: "*/5 * * * *",
  timeout: 300_000,
  execute: async ({ injector, scheduledContext }) => {
    await injector
      .get(BarionService)
      .sweepStalledPayments(scheduledContext, new Date(Date.now() - STALL_AFTER_MS));
  },
});
