import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/**
 * Guard: the integration suite's API origin is per-pool when its files run in
 * parallel (backend/integration/env.ts derives DATABASE_URL and PORT from the
 * vitest pool id). A hardcoded `localhost:<port>` in an integration source
 * sends requests to a server that does not exist — build the origin with
 * `apiBaseUrl()` from `integration/harness.ts` instead.
 */
const integrationDir = path.resolve("integration");

it("integration sources derive API URLs from the harness, not hardcoded localhost ports", () => {
  const offenders = readdirSync(integrationDir)
    .filter((file) => file.endsWith(".ts"))
    .filter((file) => {
      // localhost:5432 is postgres — only the API port moves per pool.
      return /localhost:(?!5432\b)\d+/.test(readFileSync(path.join(integrationDir, file), "utf8"));
    });

  expect(
    offenders,
    `Hardcoded localhost URLs break when integration files run in parallel on per-pool ports. Use apiBaseUrl() from ./harness instead. Offending files: ${offenders.join(", ")}`
  ).toEqual([]);
});
