import "reflect-metadata";
import "./vendure-custom-fields";
import { runMigrations } from "@vendure/core";
import { config } from "./vendure-config";

runMigrations(config)
  .then((applied) => {
    for (const migration of applied) {
      console.log(`Applied migration ${migration}`);
    }
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
