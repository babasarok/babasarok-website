/**
 * The Számlázz.hu IPN receiver's configuration (docs/adr/0021 §5,
 * docs/szamlazz-api.md §6.1). The unsigned POST trusts three things: the
 * secret token in the URL, the sender-IP allowlist, and the re-query as the
 * real check. Without a token the receiver is inactive — no token accepts
 * nothing, so an unset secret cannot take forgeries.
 */
import { z } from "zod";
import type { InjectionToken } from "@nestjs/common";

export type SzamlazzIpnConfig =
  { mode: "inactive" } | { mode: "active"; token: string; ipHeader?: string; allowedIps: string[] };

type EnvSource = Readonly<Record<string, string | undefined>>;

/** The token outside production (the TEST_ pattern of the other secrets). */
const TEST_TOKEN = "TEST_SZAMLAZZ_IPN_TOKEN";
const LIVE_TOKEN = "SZAMLAZZ_IPN_TOKEN";

/**
 * The forwarded-IP header when the API sits behind a proxy (e.g. the
 * Cloudflare front: CF-Connecting-IP); unset, the socket IP is checked.
 */
const IP_HEADER = "SZAMLAZZ_IPN_IP_HEADER";
/** CSV override of the sender-IP allowlist (docs.szamlazz.hu §6.1). */
const IP_LIST = "SZAMLAZZ_IPN_IPS";

/** The documented sender IPs (2025-08-01: docs.szamlazz.hu agent/credit_entry/other). */
const DOCUMENTED_SENDER_IPS = ["3.73.214.98", "3.76.149.232", "18.153.156.51"];

const TokenSchema = z.string().min(16, "must be a secret of at least 16 characters");

export const SZAMLAZZ_IPN_CONFIG: InjectionToken<SzamlazzIpnConfig> = Symbol("SZAMLAZZ_IPN_CONFIG");

export function szamlazzIpnConfigFromEnv(
  source: EnvSource,
  isProduction: boolean
): SzamlazzIpnConfig {
  const name = isProduction ? LIVE_TOKEN : TEST_TOKEN;
  const raw = source[name];

  if (raw === undefined || raw === "") {
    return { mode: "inactive" };
  }

  const parsed = TokenSchema.safeParse(raw);

  if (!parsed.success) {
    throw new Error(`${name}: ${parsed.error.issues[0]?.message}`);
  }

  const header = source[IP_HEADER];
  const ipList = source[IP_LIST];

  return {
    mode: "active",
    token: parsed.data,
    ipHeader: header === undefined || header === "" ? undefined : header,
    allowedIps:
      ipList === undefined || ipList === "" ? DOCUMENTED_SENDER_IPS : parseCsvIps(ipList, IP_LIST),
  };
}

function parseCsvIps(raw: string, name: string): string[] {
  const entries = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  const parsed = z.array(z.string().min(2).max(45)).safeParse(entries);

  if (!parsed.success) {
    throw new Error(`${name}: comma-separated IP addresses expected`);
  }

  return parsed.data;
}
