import { createMetaCapiApiClient } from "./api-client";
import { FakeMetaCapiClient } from "./fake-meta-capi-client";
import type { MetaCapiClient } from "./meta-capi-client";

export const BABASAROK_DOMAIN = "babasarok.net";
export const BELLACOT_DOMAIN = "bellacot.eu";

const FAKE_PIXEL_IDS: Readonly<Record<string, string>> = {
  [BABASAROK_DOMAIN]: "1683952989437942",
  [BELLACOT_DOMAIN]: "1818721342502307",
};

export interface MetaPixelTarget {
  pixelId: string;
  accessToken: string;
  testEventCode?: string;
}

export type MetaCapiConfig =
  | { mode: "fake" }
  | { mode: "disabled" }
  | {
      mode: "live";
      targets: Readonly<Record<string, MetaPixelTarget>>;
    };

type EnvSource = Readonly<Record<string, string | undefined>>;

interface DomainEnvKeys {
  domain: string;
  pixelId: string;
  accessToken: string;
  testEventCode: string;
}

const DOMAIN_ENV_KEYS: readonly DomainEnvKeys[] = [
  {
    domain: BABASAROK_DOMAIN,
    pixelId: "META_CAPI_BABASAROK_PIXEL_ID",
    accessToken: "META_CAPI_BABASAROK_ACCESS_TOKEN",
    testEventCode: "META_CAPI_BABASAROK_TEST_EVENT_CODE",
  },
  {
    domain: BELLACOT_DOMAIN,
    pixelId: "META_CAPI_BELLACOT_PIXEL_ID",
    accessToken: "META_CAPI_BELLACOT_ACCESS_TOKEN",
    testEventCode: "META_CAPI_BELLACOT_TEST_EVENT_CODE",
  },
];

function trimEnv(source: EnvSource, key: string): string | undefined {
  const raw = source[key]?.trim();

  return raw || undefined;
}

function readDomainTarget(source: EnvSource, keys: DomainEnvKeys): MetaPixelTarget | undefined {
  const pixelId = trimEnv(source, keys.pixelId);
  const accessToken = trimEnv(source, keys.accessToken);
  const testEventCode = trimEnv(source, keys.testEventCode);

  if (!pixelId && !accessToken) {
    if (testEventCode) {
      throw new Error(
        `${keys.testEventCode} is set without ${keys.pixelId} and ${keys.accessToken}`
      );
    }

    return undefined;
  }

  if (!pixelId || !accessToken) {
    throw new Error(
      `Incomplete Meta CAPI credentials for ${keys.domain}: both ${keys.pixelId} and ${keys.accessToken} must be set`
    );
  }

  return testEventCode ? { pixelId, accessToken, testEventCode } : { pixelId, accessToken };
}

export function normalizeOriginDomain(originDomain: string | null | undefined): string | null {
  const trimmed = originDomain?.trim().toLowerCase();

  if (!trimmed) {
    return null;
  }

  return trimmed.replace(/^www\./, "");
}

export function metaCapiConfigFromEnv(source: EnvSource, isProduction: boolean): MetaCapiConfig {
  const targets: Record<string, MetaPixelTarget> = {};

  for (const keys of DOMAIN_ENV_KEYS) {
    const target = readDomainTarget(source, keys);

    if (target) {
      targets[keys.domain] = target;
    }
  }

  if (Object.keys(targets).length > 0) {
    return { mode: "live", targets };
  }

  return isProduction ? { mode: "disabled" } : { mode: "fake" };
}

export function metaCapiClientFor(config: MetaCapiConfig): MetaCapiClient {
  if (config.mode === "live") {
    return createMetaCapiApiClient();
  }

  return new FakeMetaCapiClient();
}

export function metaTargetForDomain(
  config: MetaCapiConfig,
  originDomain: string | null | undefined
): MetaPixelTarget | null {
  if (config.mode === "disabled") {
    return null;
  }

  const normalized = normalizeOriginDomain(originDomain);

  if (config.mode === "fake") {
    const pixelId =
      normalized && FAKE_PIXEL_IDS[normalized]
        ? FAKE_PIXEL_IDS[normalized]
        : FAKE_PIXEL_IDS[BABASAROK_DOMAIN];

    return { pixelId, accessToken: "fake-meta-token" };
  }

  if (!normalized) {
    return null;
  }

  return config.targets[normalized] ?? null;
}
