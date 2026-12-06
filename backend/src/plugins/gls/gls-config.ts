import { z } from "zod";
import { FakeGlsClient } from "./fake-gls-client";
import type { GlsClient } from "./gls-client";
import {
  createMyGlsClient,
  GLS_COUNTRIES,
  LABEL_FORMATS,
  type LabelFormat,
  type MyGlsCountry,
  type MyGlsCredentials,
  type MyGlsEnvironment,
} from "./mygls-client";

export type GlsAccounts = Partial<Record<MyGlsCountry, MyGlsCredentials>>;

export type GlsConfig =
  | { mode: "fake"; labelFormat: LabelFormat }
  | { mode: MyGlsEnvironment; accounts: GlsAccounts; labelFormat: LabelFormat };

type EnvSource = Readonly<Record<string, string | undefined>>;

const LIVE_KEY_PREFIX = "MYGLS";

const TEST_KEY_PREFIX = "TEST_MYGLS";

const CredentialsSchema = z.object({
  accountId: z.string().regex(/^\d+$/, "must be the numeric GLS client number"),
  email: z.string().min(3),
  password: z.string().min(1),
});

const LabelFormatSchema = z.enum(LABEL_FORMATS).default("A4_2x2");

/**
 * The live GLS accounts are only ever read in production; everywhere else the
 * test-environment accounts are used when configured, and the in-process fake
 * otherwise. The Hungarian account is what production boots without-refusal
 * on (the label-creating account since ADR 0020); the Slovak account is
 * optional — fulfilling a `gls-sk-home` order is refused until it is set.
 */
export function glsConfigFromEnv(source: EnvSource, isProduction: boolean): GlsConfig {
  const labelFormat = parseLabelFormat(source);

  if (isProduction) {
    const accounts = readAccounts(source, LIVE_KEY_PREFIX);

    if (!accounts.HU) {
      throw new Error(
        `Production needs the live GLS account: set ${accountKeyNames(accountKeys(LIVE_KEY_PREFIX, "HU")).join(", ")} in the stack's .env (see docs/adr/0020-gls-labels-via-mygls-api.md)`
      );
    }

    return { mode: "live", accounts, labelFormat };
  }

  const accounts = readAccounts(source, TEST_KEY_PREFIX);

  if (GLS_COUNTRIES.every((country) => !accounts[country])) {
    return { mode: "fake", labelFormat };
  }

  return { mode: "test", accounts, labelFormat };
}

export function glsClientsFor(config: GlsConfig): Partial<Record<MyGlsCountry, GlsClient>> {
  if (config.mode === "fake") {
    return { HU: new FakeGlsClient(), SK: new FakeGlsClient() };
  }

  const clients: Partial<Record<MyGlsCountry, GlsClient>> = {};

  for (const country of GLS_COUNTRIES) {
    const credentials = config.accounts[country];

    if (credentials) {
      clients[country] = createMyGlsClient({
        environment: config.mode,
        country,
        credentials,
        labelFormat: config.labelFormat,
      });
    }
  }

  return clients;
}

function readAccounts(source: EnvSource, prefix: string): GlsAccounts {
  const accounts: GlsAccounts = {};

  for (const country of GLS_COUNTRIES) {
    const credentials = readCredentials(source, prefix, country);

    if (credentials) {
      accounts[country] = credentials;
    }
  }

  return accounts;
}

interface AccountKeys {
  accountId: string;
  email: string;
  password: string;
}

function accountKeys(prefix: string, country: MyGlsCountry): AccountKeys {
  return {
    accountId: `${prefix}_${country}_ACCOUNT_ID`,
    email: `${prefix}_${country}_EMAIL`,
    password: `${prefix}_${country}_PASSWORD`,
  };
}

/** The account's variable names in the boot-error messages (id, email, password). */
function accountKeyNames(keys: AccountKeys): string[] {
  return [keys.accountId, keys.email, keys.password];
}

function readCredentials(
  source: EnvSource,
  prefix: string,
  country: MyGlsCountry
): MyGlsCredentials | undefined {
  const keys = accountKeys(prefix, country);
  const raw = {
    accountId: source[keys.accountId],
    email: source[keys.email],
    password: source[keys.password],
  };

  const present = Object.values(raw).filter((value) => value !== undefined && value !== "");

  if (present.length === 0) {
    return undefined;
  }

  const parsed = CredentialsSchema.safeParse(raw);

  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${keyName(keys, issue.path[0])}: ${issue.message}`)
      .join("; ");

    throw new Error(
      `Incomplete GLS account in the environment (${problems}) — set all of ${accountKeyNames(keys).join(", ")} or none`
    );
  }

  return {
    username: parsed.data.email,
    password: parsed.data.password,
    clientNumber: Number(parsed.data.accountId),
  };
}

function keyName(keys: AccountKeys, field: PropertyKey | undefined): string {
  if (field === "accountId" || field === "email" || field === "password") {
    return keys[field];
  }

  return String(field);
}

function parseLabelFormat(source: EnvSource): LabelFormat {
  const parsed = LabelFormatSchema.safeParse(source.GLS_LABEL_FORMAT || undefined);

  if (!parsed.success) {
    throw new Error(`GLS_LABEL_FORMAT must be one of ${LABEL_FORMATS.join(", ")}`);
  }

  return parsed.data;
}
