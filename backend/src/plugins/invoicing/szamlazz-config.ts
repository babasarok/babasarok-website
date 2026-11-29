/**
 * Invoice automation configuration (docs/adr/0021 §6, szamlazz-api.md §1).
 * The Agent key is the recommended credential; outside production only the
 * test account's key is read. Without a key the invoicing feature is off —
 * orders still place and pay, no documents are issued.
 */
import { z } from "zod";
import { FakeSzamlazzAgent } from "./fake-szamlazz-agent";
import { createSzamlazzHttpAgent } from "./szamlazz-http-agent";
import type { SzamlazzAgent } from "./szamlazz-agent";

export type SzamlazzConfig = { mode: "off" } | { mode: "test" | "live"; agentKey: string };

type EnvSource = Readonly<Record<string, string | undefined>>;

const LIVE_KEY = "SZAMLAZZ_AGENT_KEY";
const TEST_KEY = "TEST_SZAMLAZZ_AGENT_KEY";

/** The Agent key is 42 lowercase characters (Számlázz.hu account setting). */
const KeySchema = z.string().length(42, "must be the account's Agent kulcs (42 characters)");

export function szamlazzConfigFromEnv(source: EnvSource, isProduction: boolean): SzamlazzConfig {
  const name = isProduction ? LIVE_KEY : TEST_KEY;
  const raw = source[name];

  if (raw === undefined || raw === "") {
    return { mode: "off" };
  }

  const parsed = KeySchema.safeParse(raw);

  if (!parsed.success) {
    throw new Error(`${name}: ${parsed.error.issues[0]?.message}`);
  }

  return { mode: isProduction ? "live" : "test", agentKey: parsed.data };
}

/** The in-process fake serves wherever no key is configured (local dev, tests). */
export function szamlazzAgentFor(config: SzamlazzConfig): SzamlazzAgent {
  if (config.mode === "off") {
    return new FakeSzamlazzAgent();
  }

  return createSzamlazzHttpAgent({});
}
