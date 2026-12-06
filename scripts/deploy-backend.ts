#!/usr/bin/env node
/**
 * Deploy the backend stack to the Hetzner box, health-gate it, then ship the
 * frontend (wrangler). Runs INSIDE the Cloudflare Workers build process
 * (the `pnpm run ship` command; not GitHub Actions).
 *
 * Requires (Cloudflare build env vars): DEPLOY_HOST, DEPLOY_USER,
 * DEPLOY_SSH_KEY, and DEPLOY_STACK:
 *   prod    — fixed stack under /srv/babasarok/prod
 *   preview — per-branch stack; WORKERS_CI_BRANCH (injected by Workers
 *             Builds) names the stack dir, compose project and database
 *
 * Everything that mutates the stack (per-stack flock serialisation,
 * stale-commit refusal, health gate, rollback, edge Caddy refresh, teardown
 * cron install) lives in deploy/remote/deploy-stack.ts, which is shipped
 * inside the tar and runs on the box. A failed or stale backend exits
 * nonzero, so the `&&` in the deploy script skips wrangler — the frontend
 * can never deploy from a different commit (the tree shipped to the box IS
 * this commit).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { previewSlug } from "../src/lib/preview-slug";
import { channelToken, frontendVarFlags, runtimeEnvFragment } from "./deploy-runtime-env";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function die(message: string): never {
  console.error(message);
  process.exit(1);
}

const envSchema = z.object({
  DEPLOY_HOST: z.string().min(1),
  DEPLOY_USER: z.string().min(1),
  DEPLOY_STACK: z.enum(["prod", "preview"]),
  DEPLOY_SSH_KEY: z.string().min(1),
  WORKERS_CI_BRANCH: z.string().min(1).optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  die(
    `deploy env invalid:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`
  );
}

const cfg = parsed.data;

let branch = "";
let slug = "";
if (cfg.DEPLOY_STACK === "preview") {
  if (!cfg.WORKERS_CI_BRANCH) {
    die("WORKERS_CI_BRANCH must be set (Workers Builds injects it)");
  }
  branch = cfg.WORKERS_CI_BRANCH;
  if (/['"\\]/.test(branch)) {
    die("WORKERS_CI_BRANCH contains a quote character, refusing");
  }
  slug = previewSlug(branch);
}

const runtimeEnv = runtimeEnvFragment(cfg.DEPLOY_STACK, process.env, { slug });
if (!runtimeEnv.ok) {
  die(`runtime env invalid:\n${runtimeEnv.problems.map((p) => `  ${p}`).join("\n")}`);
}

const stack = slug || cfg.DEPLOY_STACK;
const dir = `/srv/babasarok/${stack}`;
const isPreview = cfg.DEPLOY_STACK === "preview";

// The channel token rides to the remote script as a validated argv token
// (below); an invalid value stops the deploy before anything ships. The
// strict check runs before the frontend flags too, so a value the stack .env
// cannot carry fails the whole deploy with one clear message.
let eurChannelToken: string | undefined;
try {
  eurChannelToken = channelToken(process.env);
} catch (error) {
  die(error instanceof Error ? error.message : String(error));
}

function git(args: string[]): string {
  const r = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  if (r.status !== 0 || !r.stdout) {
    die(`git ${args.join(" ")} failed`);
  }
  return r.stdout.trim();
}

const commitSha = git(["rev-parse", "HEAD"]);
const commitTs = git(["show", "-s", "--format=%ct", "HEAD"]);

const tmp = mkdtempSync(path.join(tmpdir(), "babasarok-deploy-"));

try {
  const keyfile = path.join(tmp, "key");
  // Cloudflare build env can mangle multi-line secrets (newlines stripped or
  // turned into spaces), corrupting a PEM key. A base64-encoded key survives;
  // accept both forms.
  if (cfg.DEPLOY_SSH_KEY.includes("-----BEGIN")) {
    writeFileSync(
      keyfile,
      cfg.DEPLOY_SSH_KEY.endsWith("\n") ? cfg.DEPLOY_SSH_KEY : `${cfg.DEPLOY_SSH_KEY}\n`
    );
  } else {
    writeFileSync(keyfile, Buffer.from(cfg.DEPLOY_SSH_KEY, "base64"));
  }
  chmodSync(keyfile, 0o600);

  function sshArgs(command: string[]): string[] {
    return [
      "-i",
      keyfile,
      "-o",
      "StrictHostKeyChecking=accept-new",
      // A stalled transfer must die (~1 min) instead of hanging the build
      // until Cloudflare's timeout.
      "-o",
      "ServerAliveInterval=15",
      "-o",
      "ServerAliveCountMax=4",
      `${cfg.DEPLOY_USER}@${cfg.DEPLOY_HOST}`,
      ...command,
    ];
  }

  // Fresh tree each deploy: no stale files, no rsync dependency in the build
  // image. The .env lives outside repo/ so it is never touched by deploys.
  // The tree lands in a per-build tar first — only the locked remote script
  // touches the live repo dir, so an overlapping deploy cannot corrupt a
  // transfer in flight.
  const tarEntries = [
    "package.json",
    "pnpm-workspace.yaml",
    "pnpm-lock.yaml",
    "patches",
    "Dockerfile",
    ".dockerignore",
    "backend",
    "deploy",
  ];

  const tarfile = `${dir}/incoming-${process.pid}.tar`;
  const tarLocal = path.join(tmp, "tree.tar");

  const tar = spawnSync(
    "tar",
    [
      "-cf",
      tarLocal,
      "--exclude-vcs",
      "--exclude=backend/node_modules",
      "--exclude=backend/dist",
      "--exclude=backend/email-out",
      "--exclude=backend/.env",
      "--exclude=backend/.env.*",
      ...tarEntries,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" }
  );
  if (tar.status !== 0) {
    die("tar failed");
  }

  const mkdir = spawnSync("ssh", sshArgs(["mkdir", "-p", dir]), { stdio: "inherit" });
  if (mkdir.status !== 0) {
    die("ssh mkdir failed");
  }

  const put = spawnSync("ssh", sshArgs(["cat", ">", tarfile]), {
    input: readFileSync(tarLocal),
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (put.status !== 0) {
    die("tar transfer failed");
  }

  // Cloudflare-owned runtime secrets (scripts/deploy-runtime-env.ts):
  // written from the build env so rotation in the cloudflare dashboard
  // propagates on the next deploy. Piped via stdin (the secret never appears
  // in the remote command line) into a per-build temp file that the locked
  // remote script atomically moves into place — concurrent writes cannot
  // tear the live file.
  const secretTmp = `${dir}/.env.cloudflare-${process.pid}.tmp`;
  const putSecrets = spawnSync("ssh", sshArgs(["cat", ">", secretTmp]), {
    input: runtimeEnv.text,
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (putSecrets.status !== 0) {
    die("secret fragment transfer failed");
  }

  // Everything that mutates the stack runs under the two flock'd locks taken
  // by this bootstrap before the remote script runs. Arguments were
  // pre-validated above (no shell metacharacters reach the remote shell).
  const bootstrap = `set -euo pipefail
DIR="/srv/babasarok/$2"
TARFILE=$7

# One box-wide lock for the whole deploy: besides serialising this stack it
# keeps prod and preview deploys from racing the shared infra stack
# (networks override, Caddyfile, caddy reload). Not try-lock: waiting here is
# the concurrency limit for image builds, not a failure.
mkdir -p /srv/babasarok
SECONDS=0
echo "[deploy] commit $5: waiting for infra lock"
exec 8>>/srv/babasarok/.infra.lock
flock -x -w 900 8
echo "[deploy] commit $5: infra lock acquired after $SECONDS s"

mkdir -p "$DIR"
exec 9>>"$DIR/.deploy.lock"
if ! flock -x -w 600 9; then
  echo "timed out waiting for the deploy lock" >&2
  exit 1
fi
echo "[deploy] commit $5: stack lock acquired after $SECONDS s"

command -v node >/dev/null 2>&1 || {
  echo "node is not installed on the deploy box" >&2
  exit 1
}

rm -rf "$DIR/repo"
mkdir -p "$DIR/repo"
tar -xf "$TARFILE" -C "$DIR/repo"
exec node "$DIR/repo/deploy/remote/deploy-stack.ts" "$@"
`;

  const remote = spawnSync(
    "ssh",
    sshArgs([
      // Remote args are single-quoted tokens for the remote shell; branch is
      // refused on quote characters above, slug/dirs/pid are validated sets.
      "bash",
      "-s",
      "--",
      `'${cfg.DEPLOY_STACK}'`,
      `'${stack}'`,
      `'${slug}'`,
      `'${branch}'`,
      `'${commitSha}'`,
      `'${commitTs}'`,
      `'${tarfile}'`,
      `'${secretTmp}'`,
      eurChannelToken === undefined ? "''" : `'${eurChannelToken}'`,
    ]),
    { input: bootstrap, stdio: ["pipe", "inherit", "inherit"] }
  );
  if (remote.status !== 0) {
    process.exit(remote.status ?? 1);
  }

  // Frontend deploy: the backend landed first, from the same commit. The
  // Cloudflare adapter's build emits the deployable Worker config at
  // dist/server/wrangler.json (assets in dist/client).
  const frontend = spawnSync(
    "npx",
    [
      "wrangler",
      ...(isPreview
        ? ["preview", "--config", "dist/server/wrangler.json"]
        : ["deploy", "--config", "dist/server/wrangler.json"]),
      ...frontendVarFlags(process.env),
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  process.stdout.write(frontend.stdout ?? "");
  process.stderr.write(frontend.stderr ?? "");
  if (frontend.status !== 0) {
    die("frontend deploy failed");
  }

  if (isPreview) {
    // Point the stack's ADMIN_URL (order-email deep links, ADR 0008) and the
    // Barion BARION_REDIRECT_BASE (the gateway's buyer redirect, ADR 0021) at
    // this preview's stable site URL, as reported by wrangler preview. It
    // cannot be known before the first preview deploy exists, so
    // deploy-stack.ts seeds the prod site as a fallback and this overwrites
    // it as soon as the URL is real. Strict charset validation: the URL is
    // embedded in a remote shell command below.
    const previewUrl = /^https:\/\/[a-z0-9.-]+\/?$/i.exec(
      /Preview URL:\s*(\S+)/.exec(`${frontend.stdout ?? ""}\n${frontend.stderr ?? ""}`)?.at(1) ?? ""
    )?.[0];
    if (!previewUrl) {
      console.error(
        "warning: wrangler preview printed no Preview URL — ADMIN_URL keeps the prod dashboard fallback and BARION_REDIRECT_BASE the prod site fallback"
      );
    } else {
      const siteUrl = previewUrl.replace(/\/$/, "");
      const adminUrl = `${siteUrl}/dashboard`;
      const update = spawnSync(
        "ssh",
        sshArgs([
          "flock",
          "-x",
          "-w",
          "600",
          `${dir}/.deploy.lock`,
          "bash",
          "-c",
          `'upsert() { grep -q "^$1=" ${dir}/.env && sed -i "s|^$1=.*|$1=$2|" ${dir}/.env || echo "$1=$2" >> ${dir}/.env; }; ` +
            `upsert ADMIN_URL ${adminUrl}; upsert BARION_REDIRECT_BASE ${siteUrl}; ` +
            `cd ${dir} && docker compose up -d --wait vendure worker'`,
        ]),
        { stdio: "inherit" }
      );
      if (update.status !== 0) {
        console.error("warning: ADMIN_URL/BARION_REDIRECT_BASE update on the box failed");
      }
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
