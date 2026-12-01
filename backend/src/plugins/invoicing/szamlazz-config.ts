/**
 * Invoice automation configuration (docs/adr/0021 §6, szamlazz-api.md §1).
 * The Agent key is the recommended credential; outside production only the
 * test account's key and prefix are read. Each account registers its own
 * invoice-number prefix (szamlaszamElotag) — Számlázz.hu does not share one
 * between accounts — so the prefix is required alongside the key. Without a
 * key the in-process fake agent issues the documents.
 */
import { z } from "zod";
import { FakeSzamlazzAgent } from "./fake-szamlazz-agent";
import { createSzamlazzHttpAgent } from "./szamlazz-http-agent";
import type { SzamlazzAgent } from "./szamlazz-agent";

export type SzamlazzConfig =
  { mode: "off"; prefix: string } | { mode: "test" | "live"; agentKey: string; prefix: string };

type EnvSource = Readonly<Record<string, string | undefined>>;

const LIVE_KEY = "SZAMLAZZ_AGENT_KEY";
const TEST_KEY = "TEST_SZAMLAZZ_AGENT_KEY";
const LIVE_PREFIX = "SZAMLAZZ_INVOICE_PREFIX";
const TEST_PREFIX = "TEST_SZAMLAZZ_INVOICE_PREFIX";

/** The fake agent accepts any prefix; it numbers its documents FAKE-…. */
const FAKE_AGENT_PREFIX = "FAKE";

/** The Agent key is 42 lowercase characters (Számlázz.hu account setting). */
const KeySchema = z.string().length(42, "must be the account's Agent kulcs (42 characters)");

/** Számlázz.hu's prefix rule: at most 5 unaccented capital letters or digits (tudástár, számlaszám-előtag). */
const PrefixSchema = z
  .string()
  .regex(
    /^[A-Z0-9]{1,5}$/,
    "must be the account's registered Számlaszám előtag (1–5 capitals or digits)"
  );

export function szamlazzConfigFromEnv(source: EnvSource, isProduction: boolean): SzamlazzConfig {
  const keyName = isProduction ? LIVE_KEY : TEST_KEY;
  const prefixName = isProduction ? LIVE_PREFIX : TEST_PREFIX;
  const rawKey = source[keyName];
  const rawPrefix = source[prefixName];

  if (rawKey === undefined || rawKey === "") {
    return { mode: "off", prefix: rawPrefix || FAKE_AGENT_PREFIX };
  }

  const key = KeySchema.safeParse(rawKey);

  if (!key.success) {
    throw new Error(`${keyName}: ${key.error.issues[0]?.message}`);
  }

  if (rawPrefix === undefined || rawPrefix === "") {
    throw new Error(
      `${prefixName}: must be set alongside ${keyName} — the account's registered Számlaszám előtag`
    );
  }

  const prefix = PrefixSchema.safeParse(rawPrefix);

  if (!prefix.success) {
    throw new Error(`${prefixName}: ${prefix.error.issues[0]?.message}`);
  }

  return { mode: isProduction ? "live" : "test", agentKey: key.data, prefix: prefix.data };
}

/** The in-process fake serves wherever no key is configured (local dev, tests). */
export function szamlazzAgentFor(config: SzamlazzConfig): SzamlazzAgent {
  if (config.mode === "off") {
    return new FakeSzamlazzAgent();
  }

  return createSzamlazzHttpAgent({});
}
