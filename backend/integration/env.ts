import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const MAIL_VARIABLES = [
  "EMAIL_TRANSPORT",
  "SMTP_HOST",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_EMAIL_TOKEN",
  "API_ALLOWED_ORIGINS",
];

for (const name of MAIL_VARIABLES) {
  Reflect.deleteProperty(process.env, name);
}

Reflect.deleteProperty(process.env, "EUR_CHANNEL_TOKEN");

const file = new URL("../integration.env", import.meta.url);

const values = parseEnv(readFileSync(file, "utf8"));

Object.assign(process.env, values);

// Files are independent (each boots its own server), so they run in parallel:
// every pool process gets its own database and API port, derived from the
// base values in integration.env. Without VITEST_POOL_ID (e.g. a direct
// harness run) the base values are used as-is.
const poolId = process.env.VITEST_POOL_ID;

if (poolId !== undefined) {
  const { DATABASE_URL, PORT } = values;

  if (DATABASE_URL === undefined || PORT === undefined) {
    throw new Error("integration.env must define DATABASE_URL and PORT.");
  }

  const databaseUrl = new URL(DATABASE_URL);
  databaseUrl.pathname = `${databaseUrl.pathname}_${poolId}`;

  process.env.DATABASE_URL = databaseUrl.toString();
  process.env.PORT = String(Number(PORT) + Number(poolId));
}
