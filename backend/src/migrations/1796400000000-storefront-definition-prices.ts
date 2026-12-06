import type { MigrationInterface, QueryRunner } from "typeorm";
import { z } from "zod";
import { canonicalJson } from "../shared/product-definition/canonical-json";
import { definitionForStorefront } from "../shared/product-definition/storefront";
import {
  hasAnyStorefrontPrice,
  StoredProductDefinitionSchema,
} from "../shared/product-definition/stored";
import type { StoredProductDefinition } from "../shared/product-definition/stored";
import { productRevision } from "../shared/product-definition/node";

const ProductDefinitionRowsSchema = z.array(
  z.object({
    id: z.number(),
    definition: z.unknown(),
  })
);

type ProductDefinitionRow = z.output<typeof ProductDefinitionRowsSchema>[number];

async function productDefinitionRows(queryRunner: QueryRunner): Promise<ProductDefinitionRow[]> {
  return ProductDefinitionRowsSchema.parse(
    await queryRunner.query(`SELECT "id", definition FROM product_definition`)
  );
}

function withRevision(definition: StoredProductDefinition): StoredProductDefinition {
  const { revision: _oldRevision, ...facts } = definition;

  return { ...facts, revision: productRevision(definition) };
}

async function writeDefinitions(
  queryRunner: QueryRunner,
  rows: Awaited<ReturnType<typeof productDefinitionRows>>,
  project: (definition: StoredProductDefinition) => unknown
): Promise<void> {
  for (const row of rows) {
    const stored = StoredProductDefinitionSchema.parse(row.definition);
    const next = project(stored);

    if (canonicalJson(next) === canonicalJson(row.definition)) {
      continue;
    }

    await queryRunner.query(`UPDATE product_definition SET definition = $1 WHERE id = $2`, [
      JSON.stringify(next),
      row.id,
    ]);
  }
}

export class StorefrontDefinitionPrices1796400000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    const rows = await productDefinitionRows(queryRunner);

    await writeDefinitions(queryRunner, rows, withRevision);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = (await productDefinitionRows(queryRunner)).map((row) => ({
      ...row,
      stored: StoredProductDefinitionSchema.parse(row.definition),
    }));

    if (rows.some((row) => hasAnyStorefrontPrice(row.stored, "eur"))) {
      throw new Error("Cannot revert storefront definition prices while EUR amounts are stored.");
    }

    for (const row of rows) {
      const definition = definitionForStorefront(row.stored, "hu");
      const { revision: _oldRevision, ...facts } = definition;
      const flat = { ...facts, revision: productRevision(definition) };

      if (canonicalJson(flat) === canonicalJson(row.definition)) {
        continue;
      }

      await queryRunner.query(`UPDATE product_definition SET definition = $1 WHERE id = $2`, [
        JSON.stringify(flat),
        row.id,
      ]);
    }
  }
}
