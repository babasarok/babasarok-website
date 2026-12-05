/**
 * Seam: the stored JSONB definition rows and the versioned data migration
 * that upgrades their monetary values.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QueryRunner } from "typeorm";
import { TransactionalConnection } from "@vendure/core";
import { canonicalJson } from "../src/shared/product-definition/canonical-json";
import { ProductDefinitionSchema } from "../src/shared/product-definition/product";
import { StoredProductDefinitionSchema } from "../src/shared/product-definition/stored";
import type { StoredProductDefinition } from "../src/shared/product-definition/stored";
import { productRevision } from "../src/shared/product-definition/node";
import { StorefrontDefinitionPrices1796400000000 } from "../src/migrations/1796400000000-storefront-definition-prices";
import { startServer, type IntegrationServer } from "./harness";
import { z } from "zod";

let server: IntegrationServer;

const DefinitionRowSchema = z.array(z.object({ definition: z.unknown() }));

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

describe("per-storefront definition migration", () => {
  it("wraps flat amounts, recomputes the revision and safely reruns", async () => {
    const connection = server.app.get(TransactionalConnection);
    const queryRunner = connection.rawConnection.createQueryRunner();
    const legacy = ProductDefinitionSchema.parse({
      id: "migration-storefront-prices",
      basePrice: 9000,
      pricing: { kind: "unit" },
      fields: [
        {
          id: "size",
          kind: "choice",
          label: { hu: "Méret" },
          presentation: "radio",
          visibility: { kind: "always" },
          options: [{ id: "small", label: { hu: "Kicsi" }, price: 500 }],
        },
        {
          id: "embroidery",
          kind: "embroidery",
          label: { hu: "Hímzés" },
          visibility: { kind: "always" },
          pricing: { kind: "per-word", pricePerWord: 250 },
        },
      ],
      forbiddenMaterialCombinations: [],
    });
    const migration = new StorefrontDefinitionPrices1796400000000();

    await queryRunner.connect();

    try {
      await queryRunner.query(
        `INSERT INTO product_definition ("productId", definition, "nativeProductId") VALUES ($1, $2, NULL)`,
        [legacy.id, JSON.stringify(legacy)]
      );
      await migration.up(queryRunner);

      const migrated = await storedDefinitionByProductId(queryRunner, legacy.id);

      expect(migrated.basePrice).toEqual({ hu: 9000 });
      expect(migrated.fields).toMatchObject([
        {
          kind: "choice",
          options: [{ price: { hu: 500 } }],
        },
        {
          kind: "embroidery",
          pricing: { kind: "per-word", pricePerWord: { hu: 250 } },
        },
      ]);
      expect(migrated.revision).toBe(productRevision(migrated));

      const firstPass = canonicalJson(migrated);

      await migration.up(queryRunner);

      expect(canonicalJson(await storedDefinitionByProductId(queryRunner, legacy.id))).toBe(
        firstPass
      );
    } finally {
      await queryRunner.release();
    }
  });
});

async function storedDefinitionByProductId(
  queryRunner: QueryRunner,
  productId: string
): Promise<StoredProductDefinition> {
  const rows = DefinitionRowSchema.parse(
    await queryRunner.query(`SELECT definition FROM product_definition WHERE "productId" = $1`, [
      productId,
    ])
  );
  const row = rows[0];

  if (row === undefined) {
    throw new Error(`Missing definition row: ${productId}`);
  }

  return StoredProductDefinitionSchema.parse(row.definition);
}
