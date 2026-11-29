import { ScheduledTask } from "@vendure/core";
import { SzamlazzSweepService } from "./szamlazz-sweep.service";

/** Runs in the worker process (DefaultSchedulerStrategy); the server ignores it. */
export const szamlazzSweepTask = new ScheduledTask({
  id: "szamlazz-reconciliation-sweep",
  description: "Számlázz.hu fizetési egyeztetés 6 óránként (elveszett IPN, határidő-figyelés)",
  schedule: "0 */6 * * *",
  execute: async ({ injector, scheduledContext }) => {
    await injector.get(SzamlazzSweepService).sweep(scheduledContext);
  },
});
