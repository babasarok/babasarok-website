export type DeployStack = "prod" | "preview";

const GLS_COUNTRIES = ["HU", "SK"] as const;

/** One GLS account's variable names, derived the way `gls-config.ts` reads them. */
function glsAccountKeys(prefix: string, country: string): string[] {
  return [
    `${prefix}_${country}_ACCOUNT_ID`,
    `${prefix}_${country}_EMAIL`,
    `${prefix}_${country}_PASSWORD`,
  ];
}

const GLS_HU_LIVE_KEYS = glsAccountKeys("MYGLS", "HU");

const GLS_LIVE_KEYS = GLS_COUNTRIES.flatMap((country) => glsAccountKeys("MYGLS", country));

const GLS_TEST_KEYS = GLS_COUNTRIES.flatMap((country) => glsAccountKeys("TEST_MYGLS", country));

const BARION_LIVE_KEYS = ["BARION_POS_KEY", "BARION_PAYEE_EMAIL"] as const;

const BARION_TEST_KEYS = ["TEST_BARION_POS_KEY", "TEST_BARION_PAYEE_EMAIL"] as const;

const SZAMLAZZ_LIVE_KEYS = [
  "SZAMLAZZ_AGENT_KEY",
  "SZAMLAZZ_INVOICE_PREFIX",
  "SZAMLAZZ_IPN_TOKEN",
  "SZAMLAZZ_IPN_IP_HEADER",
] as const;

const SZAMLAZZ_TEST_KEYS = [
  "TEST_SZAMLAZZ_AGENT_KEY",
  "TEST_SZAMLAZZ_INVOICE_PREFIX",
  "TEST_SZAMLAZZ_IPN_TOKEN",
  "SZAMLAZZ_IPN_IP_HEADER",
] as const;

const CARRIED_KEYS = {
  prod: [
    "CLOUDFLARE_EMAIL_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    ...GLS_LIVE_KEYS,
    "GLS_LABEL_FORMAT",
    ...BARION_LIVE_KEYS,
    ...SZAMLAZZ_LIVE_KEYS,
  ],
  preview: [...GLS_TEST_KEYS, "GLS_LABEL_FORMAT", ...BARION_TEST_KEYS, ...SZAMLAZZ_TEST_KEYS],
} as const satisfies Record<DeployStack, readonly string[]>;

const RUNTIME_ONLY_KEYS = new Set<string>([...CARRIED_KEYS.prod, ...CARRIED_KEYS.preview]);

/**
 * The build environment without the backend's runtime variables, for the
 * dashboard build: it loads vendure-config.ts, whose env checks would
 * otherwise validate the live accounts (a live Barion shop needs origins
 * only the deployed stack has) — the static dashboard needs none of them.
 */
export function withoutRuntimeKeys(
  source: Readonly<Record<string, string | undefined>>
): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !RUNTIME_ONLY_KEYS.has(key)));
}

// Only the Hungarian account is required: a prod deploy without it stops,
// while the Slovak account is optional — fulfilling a gls-sk-home order is
// refused until its variables exist.
const REQUIRED_KEYS = {
  prod: GLS_HU_LIVE_KEYS,
  preview: [],
} satisfies Record<DeployStack, readonly string[]>;

/** The frontend Worker's runtime variables carried from the Cloudflare build environment. */
const FRONTEND_CARRIED_KEYS = ["EUR_STOREFRONT_TOKEN"] as const;

/**
 * The frontend Worker's runtime bindings as wrangler `--var` argv flags: the
 * build variables are build-time only, so the ship script passes each
 * present key to `wrangler deploy`/`wrangler preview` explicitly. A key
 * absent from the build environment binds nothing — the EUR storefront
 * stays dark until its variable is set (Production at go-live).
 */
export function frontendVarFlags(source: Readonly<Record<string, string | undefined>>): string[] {
  const flags: string[] = [];

  for (const key of FRONTEND_CARRIED_KEYS) {
    const value = source[key];

    if (!value) {
      continue;
    }

    if (/['\n\r:]/.test(value)) {
      throw new Error(`${key} contains a character the wrangler --var flag cannot carry`);
    }

    flags.push("--var", `${key}:${value}`);
  }

  return flags;
}

/**
 * The EUR channel token carried from the build environment: one secret feeds
 * both sides of the storefront — the site's `EUR_STOREFRONT_TOKEN` runtime
 * binding (`frontendVarFlags`) and the backend stack's `EUR_CHANNEL_TOKEN`,
 * which `deploy-stack.ts` writes into the stack's `.env` before the
 * containers boot. The build variable keeps the site-side name; the ADR's
 * backend-first ordering is structural: the ship script lands the backend
 * before the frontend, from the same value. Absent from the build
 * environment, nothing is written or bound — the EUR storefront stays dark
 * (fail-closed). The `$` refusal covers the stack `.env`, where docker
 * compose interpolates unquoted values.
 */
export function channelToken(
  source: Readonly<Record<string, string | undefined>>
): string | undefined {
  const value = source.EUR_STOREFRONT_TOKEN;

  if (value === undefined || value.trim() === "") {
    return undefined;
  }

  if (/['\n\r:$]/.test(value)) {
    throw new Error(
      "EUR_STOREFRONT_TOKEN contains a character the deploy cannot carry (quote, newline, ':' or '$')"
    );
  }

  return value;
}

/** The frontend Worker's runtime variables carried from the Cloudflare build environment. */
const FRONTEND_CARRIED_KEYS = ["EUR_STOREFRONT_TOKEN"] as const;

/**
 * The frontend Worker's runtime bindings as wrangler `--var` argv flags: the
 * build variables are build-time only, so the ship script passes each
 * present key to `wrangler deploy`/`wrangler preview` explicitly. A key
 * absent from the build environment binds nothing — the EUR storefront
 * stays dark until its variable is set (Production at go-live).
 */
export function frontendVarFlags(source: Readonly<Record<string, string | undefined>>): string[] {
  const flags: string[] = [];

  for (const key of FRONTEND_CARRIED_KEYS) {
    const value = source[key];

    if (!value) {
      continue;
    }

    if (/['\n\r:]/.test(value)) {
      throw new Error(`${key} contains a character the wrangler --var flag cannot carry`);
    }

    flags.push("--var", `${key}:${value}`);
  }

  return flags;
}

/**
 * The EUR channel token carried from the build environment: one secret feeds
 * both sides of the storefront — the site's `EUR_STOREFRONT_TOKEN` runtime
 * binding (`frontendVarFlags`) and the backend stack's `EUR_CHANNEL_TOKEN`,
 * which `deploy-stack.ts` writes into the stack's `.env` before the
 * containers boot. The build variable keeps the site-side name; the ADR's
 * backend-first ordering is structural: the ship script lands the backend
 * before the frontend, from the same value. Absent from the build
 * environment, nothing is written or bound — the EUR storefront stays dark
 * (fail-closed). The `$` refusal covers the stack `.env`, where docker
 * compose interpolates unquoted values.
 */
export function channelToken(
  source: Readonly<Record<string, string | undefined>>
): string | undefined {
  const value = source.EUR_STOREFRONT_TOKEN;

  if (value === undefined || value.trim() === "") {
    return undefined;
  }

  if (/['\n\r:$]/.test(value)) {
    throw new Error(
      "EUR_STOREFRONT_TOKEN contains a character the deploy cannot carry (quote, newline, ':' or '$')"
    );
  }

  return value;
}

export type RuntimeEnvFragment = { ok: true; text: string } | { ok: false; problems: string[] };

/**
 * The stack's `.env.cloudflare`: the Cloudflare build variables the stack's
 * backend reads at runtime, allowlisted per stack. Values are single-quoted
 * because docker compose interpolates `$` in unquoted and double-quoted
 * env_file values.
 *
 * The Barion URL origins are derived, never set: PUBLIC_API_URL is the API
 * origin (preview: the branch's `api-<slug>` host; prod: the existing
 * PUBLIC_VENDURE_API_URL build variable), and BARION_REDIRECT_BASE is the
 * site origin (prod: the SITE_URL build variable; preview: written by
 * deploy-backend.ts after `wrangler preview` reports the URL, into the
 * stack's .env beside ADMIN_URL).
 */
export function runtimeEnvFragment(
  stack: DeployStack,
  source: Readonly<Record<string, string | undefined>>,
  context: { slug?: string } = {}
): RuntimeEnvFragment {
  const problems: string[] = [];

  for (const key of REQUIRED_KEYS[stack]) {
    if (!source[key]) {
      problems.push(
        `${key} is missing: set it in Cloudflare → Workers Builds → Build variables (Production) — see docs/external-services.md (GLS / MyGLS)`
      );
    }
  }

  const lines: string[] = [];

  for (const key of CARRIED_KEYS[stack]) {
    const value = source[key];

    if (!value) {
      continue;
    }

    if (/['\n\r]/.test(value)) {
      problems.push(
        `${key} contains a single quote or a line break, which the env file cannot carry`
      );
      continue;
    }

    lines.push(`${key}='${value}'`);
  }

  if (stack === "preview" && context.slug) {
    lines.push(`PUBLIC_API_URL='https://api-${context.slug}.babasarok.net'`);
  }

  if (stack === "prod") {
    if (source.PUBLIC_VENDURE_API_URL) {
      lines.push(`PUBLIC_API_URL='${source.PUBLIC_VENDURE_API_URL}'`);
    }

    if (source.SITE_URL) {
      lines.push(`BARION_REDIRECT_BASE='${source.SITE_URL}'`);
    }
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }

  return { ok: true, text: `${lines.join("\n")}\n` };
}
