/**
 * Seam: boot recovery's row selection versus the definition table's sync
 * state. The harness boots the server process — Vendure's process context
 * makes the worker-only boot gate a no-op here — so the test invokes the
 * recovery method directly; in production the worker's bootstrap calls it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { TransactionalConnection } from "@vendure/core";
import { ProductDefinition } from "../dist/plugins/product/product.entity";
import { ProductDefinitionService } from "../dist/plugins/product/product-definition.service";
import type { StoredProductDefinitionInput } from "../src/shared/product-definition/stored";
import { run, startServer, type IntegrationServer } from "./harness";

const SYNC_ID = "m17-sync-recovery";

const DefinitionStateSchema = z.object({
  productDefinition: z.object({
    syncState: z.string(),
    syncError: z.string().nullable(),
  }),
});

const DEFINITION_STATE = `query($productId: String!) {
  productDefinition(productId: $productId) { syncState syncError }
}`;

const CREATE_DEFINITION = `mutation($definition: JSON!, $name: String!) {
  createProductDefinition(definition: $definition, name: $name) { productId }
}`;

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

describe("sync recovery", () => {
  it("re-queues a failed definition whose cause is gone, clearing the stored error without a new save", async () => {
    await run(
      server.supersetAdmin,
      CREATE_DEFINITION,
      { definition: definitionInput(SYNC_ID), name: "M17 Szenko helyreállítás" },
      z.unknown()
    );
    await waitForSync(SYNC_ID);

    const repo = server.app
      .get(TransactionalConnection)
      .rawConnection.getRepository(ProductDefinition);

    await repo.update(
      { productId: SYNC_ID },
      {
        syncState: "failed",
        syncError: "A(z) hu csatornán nem található a változat: 3181",
      }
    );

    await server.app.get(ProductDefinitionService).recoverUnfinishedSyncs();

    const healed = await waitForSync(SYNC_ID);

    expect(healed.syncState).toBe("synced");
    expect(healed.syncError).toBeNull();
  });
});

async function waitForSync(
  productId: string
): Promise<z.output<typeof DefinitionStateSchema>["productDefinition"]> {
  let last: z.output<typeof DefinitionStateSchema>["productDefinition"] | null = null;

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { productDefinition } = await run(
      server.admin,
      DEFINITION_STATE,
      { productId },
      DefinitionStateSchema
    );

    if (productDefinition.syncState === "synced") {
      return productDefinition;
    }

    last = productDefinition;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(
    `The definition sync did not finish in time: ${productId} (${last?.syncError ?? last?.syncState})`
  );
}

function definitionInput(id: string): StoredProductDefinitionInput {
  return {
    id,
    basePrice: { hu: 9000 },
    pricing: { kind: "unit" },
    fields: [
      {
        kind: "choice",
        id: "szin",
        label: { hu: "Szín" },
        presentation: "select",
        visibility: { kind: "always" },
        options: [
          { id: "kek", label: { hu: "Kék" }, price: { hu: 0 } },
          { id: "piros", label: { hu: "Piros" }, price: { hu: 200 } },
        ],
      },
    ],
    forbiddenMaterialCombinations: [],
  };
}
