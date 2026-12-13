import "reflect-metadata";
import "./vendure-custom-fields";
import { bootstrapWorker, runMigrations } from "@vendure/core";
import { config } from "./vendure-config";

runMigrations(config)
  .then(() => bootstrapWorker(config))
  .then((worker) => worker.startJobQueue())
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
