/**
 * Seam: the gls-prepaid-method-name migration vs. shipping_method_translation
 * rows already in the database. The seed never overwrites existing rows, so a
 * database that already had the method carries the old seeded default
 * ("GLS házhozszállítás előre utalással") — the migration renames exactly
 * those rows; an owner-edited name and another method's row (even one that
 * carries the same old default name) stay untouched; a re-run changes
 * nothing; and the mirror down reverts the rename under the same guard. The
 * English translation (production's, entered on the dashboard) follows.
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
const OLD_ENGLISH = "GLS home delivery, bank transfer in advance";
const NEW_ENGLISH = "GLS home delivery";
const OWNER_EDITED_ENGLISH = "GLS home delivery (prepaid)";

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

async function methodName(code: string, languageCode = "hu"): Promise<string | undefined> {
  const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });

  try {
    const { rows } = await pool.query<{ name: string }>(
      `SELECT t."name" AS name
       FROM "shipping_method_translation" t
       JOIN "shipping_method" m ON m."id" = t."baseId"
       WHERE m."code" = $1 AND t."languageCode" = $2`,
      [code, languageCode]
    );

    return rows[0]?.name;
  } finally {
    await pool.end();
  }
}

/** The English translation as production holds it (entered on the dashboard, not seeded). */
async function setEnglishName(code: string, name: string): Promise<void> {
  const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });

  try {
    await pool.query(
      `INSERT INTO "shipping_method_translation" ("languageCode", "name", "baseId")
       SELECT 'en', $1, "id" FROM "shipping_method" WHERE "code" = $2
       ON CONFLICT ("languageCode", "baseId") DO UPDATE SET "name" = EXCLUDED."name"`,
      [name, code]
    );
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

  it("renames the English translation the same way, under the same guards", async () => {
    await setMethodName("gls-elore-utalas", OLD_DEFAULT);
    await setEnglishName("gls-elore-utalas", OLD_ENGLISH);
    await setEnglishName("gls-utanvet", OLD_ENGLISH);

    await runStatements(GLS_PREPAID_METHOD_NAME_UP_STATEMENTS);

    expect(await methodName("gls-elore-utalas", "en")).toBe(NEW_ENGLISH);
    expect(await methodName("gls-elore-utalas")).toBe(NEW_DEFAULT);
    expect(await methodName("gls-utanvet", "en")).toBe(OLD_ENGLISH);

    await setEnglishName("gls-elore-utalas", OWNER_EDITED_ENGLISH);
    await runStatements(GLS_PREPAID_METHOD_NAME_UP_STATEMENTS);

    expect(await methodName("gls-elore-utalas", "en")).toBe(OWNER_EDITED_ENGLISH);

    await setEnglishName("gls-elore-utalas", NEW_ENGLISH);
    await runStatements(GLS_PREPAID_METHOD_NAME_DOWN_STATEMENTS);

    expect(await methodName("gls-elore-utalas", "en")).toBe(OLD_ENGLISH);
    expect(await methodName("gls-elore-utalas")).toBe(OLD_DEFAULT);
  });
});
