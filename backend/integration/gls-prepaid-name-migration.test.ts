/**
 * Seam: the gls-prepaid-method-name migration vs. shipping_method_translation
 * rows already in the database. The seed never overwrites existing rows, so a
 * database that already had the method carries the old seeded default
 * ("GLS házhozszállítás előre utalással") — the migration renames exactly
 * those rows; an owner-edited name and another method's row (even one that
 * carries the same old default name) stay untouched; a re-run changes
 * nothing; and the mirror down reverts the rename under the same guard.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  GLS_PREPAID_METHOD_NAME_DOWN_STATEMENTS,
  GLS_PREPAID_METHOD_NAME_UP_STATEMENTS,
} from "../dist/migrations/1796300000000-gls-prepaid-method-name";
import { env } from "../dist/env";
import { startServer, type IntegrationServer } from "./harness";

const OLD_DEFAULT = "GLS házhozszállítás előre utalással";
const NEW_DEFAULT = "GLS házhozszállítás";
const OWNER_EDITED = "GLS házhozszállítás (utánvét előleggel)";

let server: IntegrationServer;

async function runStatements(statements: readonly string[]): Promise<void> {
  const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    for (const statement of statements) {
      await client.query(statement);
    }

    await client.query("COMMIT");
  } finally {
    client.release();
    await pool.end();
  }
}

/** Puts one method's translation into an arbitrary pre-migration shape. */
async function setMethodName(code: string, name: string): Promise<void> {
  const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });

  try {
    await pool.query(
      `UPDATE "shipping_method_translation"
       SET "name" = $1, "updatedAt" = now()
       WHERE "baseId" IN (SELECT "id" FROM "shipping_method" WHERE "code" = $2)`,
      [name, code]
    );
  } finally {
    await pool.end();
  }
}

async function methodName(code: string): Promise<string | undefined> {
  const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });

  try {
    const { rows } = await pool.query<{ name: string }>(
      `SELECT t."name" AS name
       FROM "shipping_method_translation" t
       JOIN "shipping_method" m ON m."id" = t."baseId"
       WHERE m."code" = $1`,
      [code]
    );

    return rows[0]?.name;
  } finally {
    await pool.end();
  }
}

beforeAll(async () => {
  server = await startServer();
});

afterAll(async () => {
  await server.stop();
});

describe("the gls-prepaid-method-name migration", () => {
  it("renames only the prepaid method's rows still at the seeded default", async () => {
    await setMethodName("gls-elore-utalas", OLD_DEFAULT);
    await setMethodName("gls-utanvet", OWNER_EDITED);
    // Adversarial: another method whose name equals the old default must not
    // be touched — the migration scopes its rows by the method's code.
    await setMethodName("szemelyes", OLD_DEFAULT);

    await runStatements(GLS_PREPAID_METHOD_NAME_UP_STATEMENTS);

    expect(await methodName("gls-elore-utalas")).toBe(NEW_DEFAULT);
    expect(await methodName("gls-utanvet")).toBe(OWNER_EDITED);
    expect(await methodName("szemelyes")).toBe(OLD_DEFAULT);

    await runStatements(GLS_PREPAID_METHOD_NAME_UP_STATEMENTS);

    expect(await methodName("gls-elore-utalas")).toBe(NEW_DEFAULT);

    await runStatements(GLS_PREPAID_METHOD_NAME_DOWN_STATEMENTS);

    expect(await methodName("gls-elore-utalas")).toBe(OLD_DEFAULT);
    expect(await methodName("gls-utanvet")).toBe(OWNER_EDITED);
    expect(await methodName("szemelyes")).toBe(OLD_DEFAULT);
  });
});
