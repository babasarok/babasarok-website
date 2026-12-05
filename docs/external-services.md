# External services inventory

Everything the site depends on that does **not** live in this repo: accounts,
dashboards, DNS, keys. The repo can be cloned fresh and still know nothing
about these — this page is the map. Runbook-style clicking instructions stay
in [infra-setup.md](infra-setup.md); this doc records _what exists and why_.

Last verified: 2026-10-25.

## Topology at a glance

```
Visitor ──▶ Cloudflare (babasarok.net zone, static site Worker)
                 │  checkout/order POST
                 ▼
        api.babasarok.net (DNS-only) ──▶ Hetzner box 178.105.79.2
                                          ├─ edge stack: Caddy (TLS, routing)
                                          │              postgres (preview DBs)
                                          ├─ prod stack: vendure + worker + postgres
                                          └─ preview stacks: vendure + worker (per branch)
Order emails ◀── Cloudflare Email Sending (REST, from the box over 443)
Content edits ──▶ Tina Cloud (CMS) ──▶ GitHub repo ──▶ Workers Builds (rebuild)
```

## Hetzner VPS

- **Host:** 178.105.79.2 (IPv4), `2a01:4f8:c013:832f::1` (IPv6, first address
  of the /64). ARM64 "CAX21" (4 vCPU / 8 GB / 80 GB), Ubuntu 26.04, location
  Falkenstein/Helsinki per the runbook. All stack images publish arm64 builds.
- **Firewall:** `ufw` allows 22/80/443 only. Notably **25/465 are blocked
  (Hetzner policy)** — this is why mail leaves via Cloudflare's REST API over
  443, never SMTP.
- **SSH keys** (see `~/.ssh/` on the user's machine):
  - `babasarok_bootstrap` — agent/root access. Stays on the user's machine,
    never leaves it, never goes into any CI variable.
  - `babasarok_cfdeploy` — least-privilege deploy key; authorized **only** in
    the `deploy` user's `authorized_keys` on the box, and pasted as
    `DEPLOY_SSH_KEY` into the Cloudflare build env. Not on this machine.
- **Box layout:** `/srv/babasarok/{infra,prod,<preview-slug>}`; each stack dir
  holds its `docker-compose.yml`, `.env` (box-permanent secrets), and
  `repo/` (fresh tree per deploy) plus `commit.txt` (last-deployed commit +
  timestamp, drives the stale-deploy refusal).
- **Secrets placement policy** (decided with the user):
  - Box-permanent, never in CI: `POSTGRES_PASSWORD`, `TOKEN_SECRET`,
    `SUPERADMIN_*` (superadmin also in the shared password manager).
  - Cloudflare-only, never on the box: `DEPLOY_HOST/USER/SSH_KEY`,
    `TINA_CMS_*`, `GTM_ID`, `SITE_URL`, `PUBLIC_VENDURE_API_URL`.
  - Cloudflare-owned runtime secrets carried into the box at deploy time via
    the stack's `.env.cloudflare` (env_file layering, last file wins),
    allowlisted per stack in `scripts/deploy-runtime-env.ts` — rotation in
    the CF dashboard propagates on the next deploy. Prod:
    `CLOUDFLARE_EMAIL_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `MYGLS_HU_*`,
    `GLS_LABEL_FORMAT`, `BARION_POS_KEY`, `BARION_PAYEE_EMAIL`; previews:
    `TEST_MYGLS_HU_*`, `GLS_LABEL_FORMAT`, `TEST_BARION_POS_KEY`,
    `TEST_BARION_PAYEE_EMAIL` (never the live accounts or the email
    transport). The Barion URL origins are derived, not set:
    `PUBLIC_API_URL` from the branch's `api-<slug>` host on previews and
    from `PUBLIC_VENDURE_API_URL` in prod; `BARION_REDIRECT_BASE` from
    `SITE_URL` in prod and from the `wrangler preview` URL on previews
    (written into the stack's `.env` beside `ADMIN_URL` per deploy).
- **Cron on the box:** nightly `docker system prune -af` (in the `deploy`
  user's crontab, installed by every deploy — note it runs as `deploy`, whose
  docker-group membership makes it work); hourly `preview-teardown.ts` plus
  crash-leftover cleanup (stale `incoming-*.tar` and `.env.cloudflare-*.tmp`
  files older than 2h are deleted).
- **Backups:** hourly prod DB dumps on the box — `deploy/infra/db-backup.ts`
  (cron installed by the deploy) writes a compressed `pg_dump -Fc` archive to
  `/srv/babasarok/backups` every hour and keeps 14 days; every prod deploy
  additionally dumps right before its migrations run. Files are named
  `prod[-predeploy]-{YYYYMMDD}-{HHMM}-{commit8}.dump`, so a dump can be
  matched to the commit that was (or was about to be) deployed. Restore a
  dump with
  `pg_restore` into a scratch DB to inspect or selectively recover data. On
  top of that: Hetzner server backups (paid, enabled in the Hetzner Cloud
  console — 7 rotating snapshots of the whole server incl. the postgres
  volume, taken on Hetzner's schedule). The dumps cover dashboard mistakes
  and bad edits; the Hetzner snapshots cover box loss and volume corruption,
  but their restore is a full-server restore. The `babasarok-prod_pgdata`
  volume lives only on that server.
- **Monitoring: uptime.attilagreguss.co.uk** polls the prod health endpoint
  (`https://api.babasarok.net/health`, which Vendure serves) and alerts the
  owner on failure. Preview stacks are not polled.
- **Access for agents:** `ssh -i ~/.ssh/babasarok_bootstrap root@178.105.79.2`.
  Container logs via `docker logs <container>`; Cloudflare build logs are
  dashboard-only (see below).

## Cloudflare (one account, several products)

The zone `babasarok.net` and the Workers Builds service live in the same
account (account id `b64cf6f65472d9a85a44d39f7a68c81a`).

### DNS (zone babasarok.net)

| Type           | Name                       | Content                 | Proxy     |
| -------------- | -------------------------- | ----------------------- | --------- |
| A/AAAA         | `api`                      | box IPs (see above)     | No (grey) |
| A/AAAA         | `*`                        | box IPs (see above)     | No (grey) |
| TXT            | `_dmarc`                   | `v=DMARC1; p=none`      | —         |
| (per provider) | SPF/DKIM for Email Sending | as Cloudflare specifies | —         |

- DNS-only (not proxied) is deliberate: Caddy on the box issues its own TLS
  via HTTP-01; proxying would break that.
- The wildcard covers every preview host (`api-<slug>.babasarok.net`) and
  `www` (Caddy 301s `www` → apex; the site itself is served by the Worker).
- Old `api-test` records from the retired test stack are deletable.

### Workers Builds (static site + deploy chain)

- **Worker name: `babasarok-website`** — must match `wrangler.jsonc`'s
  `name`. (The dashboard URL shows the same string, but that's the build
  service path, not proof; the `name` field and the Worker are the pair that
  must agree. Prod deploys on `main` verify the current value.)
- **Build command:** `pnpm run build`. **Deploy command:** `pnpm run ship`
  — which first deploys the backend over SSH (health-gated, serialized,
  stale-refusing — see infra-setup §6–7), then runs `wrangler deploy`
  (production) or `wrangler preview` (non-main branch builds).
- **Preview quirk (known Cloudflare bug, workers-sdk#15682):** branch builds
  must use `wrangler preview`; `wrangler deploy` from a branch build fails
  with a misleading "name must match" error because `WRANGLER_CI_MATCH_TAG`
  carries the preview script's tag. `package.json`'s `deploy` dispatches on
  `DEPLOY_STACK` for this reason.
- **Rollback button: unsupported by design.** A CF rollback re-promotes an
  old frontend version _without_ redeploying the backend, breaking the
  backend+frontend same-commit invariant; and the box's `commit.txt` guard
  refuses builds of older commits anyway. Roll back by pushing a fresh
  commit (`git revert` + push, or `git commit --allow-empty` to re-ship).
- **Build env variables** (Production / Preview): `DEPLOY_HOST`,
  `DEPLOY_USER` (`deploy`), `DEPLOY_STACK` (`prod`/`preview`),
  `DEPLOY_SSH_KEY`, `PUBLIC_VENDURE_API_URL` (prod: `https://api.babasarok.net`;
  previews: none fixed — the preview build command derives
  `https://api-<slug>.babasarok.net` via `the shared previewSlug() helper (src/lib/preview-slug.ts)`), plus
  `TINA_CMS_*`, `GTM_ID`, `SITE_URL`.
- **Concurrency:** paid plan allows parallel builds that don't cancel each
  other; the per-stack `flock` + commit-timestamp guard on the box makes
  that safe (infra-setup §6.5).

### Email Sending (public beta)

- Vendure sends order emails through Cloudflare's **REST API** (custom
  `CloudflareEmailSender` in `backend/src/email/`), because SMTP ports are
  blocked on Hetzner. Requires the Workers **Paid** plan.- Secrets: `CLOUDFLARE_EMAIL_TOKEN` (API token), `CLOUDFLARE_ACCOUNT_ID` —
  set in the CF dashboard, carried to the box via `.env.cloudflare`.
- From address: `orders@babasarok.net` (`ORDER_EMAIL_FROM` on the box); buyer
  replies must reach a real mailbox, so Email Routing forwards
  `orders@babasarok.net` to the owner's gmail (see below).
- Admin link: the owner notification email deep-links to the order
  (`ADMIN_URL` + `orders/<id>`); the dashboard lives on the site
  (`https://babasarok.net/dashboard`, ADR 0008). `ADMIN_URL` is per-stack:
  previews are seeded with the prod dashboard and then updated by the deploy
  script to the preview's own site URL (parsed from `wrangler preview`
  output) right after the frontend deploy.
- Limitations surfaced during review: path-only attachments throw (future
  invoice milestone must inline content); suppressed recipients and
  permanent-bounce retries are not surfaced beyond the sender's nonzero
  throw when nothing is delivered/queued.

### Email Routing

- Forwards `orders@babasarok.net` (and the site's contact address) to
  **`halminoemi99@gmail.com`** — the owner's mailbox, also read from Tina
  content (`config.address.email`) as the owner-notification target.

## Tina Cloud

- CMS backend for content editing. Repo side: `tina/config.ts` reads
  `TINA_CMS_CLIENT_ID` / `TINA_CMS_CLIENT_TOKEN`; branch selection follows
  `WORKERS_CI_BRANCH`/CI fallbacks, defaulting to `main`.
- The committed Tina schema (`tina/tina-lock.json` is generated from it) must
  be **pushed to Tina Cloud** when collections change; local builds use
  `npm run build:local` (`--local --skip-cloud-checks`) to not require it.
- `fabformURL` is a legacy CMS field (pre-Vendure form target) still present
  in the schema/content but unused by code; removing it is the noted trigger
  for a Tina schema push.

## Analytics / tracking (loaded client-side)

- **Google Tag Manager** (`GTM_ID` build var) in `Base.astro`; consent-gated
  per [docs/specs/consent-tracking.md](specs/consent-tracking.md). Conversion
  tracking fires only on successful order submission (now the Vendure
  response, previously the Web3Forms submission).
- **Meta Pixel** loaded via GTM; same consent rules.
- No other third-party scripts ship.

## GitHub

- Canonical repo: `babasarok/babasarok-website` (transferred ownership — old
  URLs 301 to it; it is the same repo, not a fork).
- GitHub Actions runs PR checks only (no deploy); Cloudflare Workers Builds
  watches the repo and deploys on push to `main` (prod) and non-main branches
  (previews, when enabled).
- Issues live on `Gr3q/babasarok-website` (see `docs/agents/issue-tracker.md`).

## GLS / MyGLS (shipping)

- **Contract:** GLS Hungary business account (ügyfélazonosító
  `100021942`); the owner works parcels in the MyGLS web UI (mygls.hu).
  A second, GLS Slovakia account serves the EUR channel's Slovak delivery
  (`api.mygls.sk`; [ADR 0020](adr/0020-gls-labels-via-mygls-api.md)'s
  multi-account amendment) — optional until provisioned: fulfilling a
  `gls-sk-home` order is refused while its variables are absent.
- **API:** the MyGLS API (`api.mygls.hu`, REST/JSON — SOAP exists, unused;
  group ShipIT is not used for HU) — integration design in
  [ADR 0020](adr/0020-gls-labels-via-mygls-api.md), developer docs at
  `api.mygls.hu/docs/MyGLS_API.pdf`. Per-country domains (7 countries,
  e.g. `api.mygls.sk`); a test environment exists per country
  (`api.test.mygls.<tld>`).
- **API access status:** the test environment works with the test
  account GLS provisioned (verified 2026-11-19); GLS confirmed
  (2026-11-19) that the owner's MyGLS web login is the live API credential
  set. GLS contact: connect@gls-hungary.com, 06-29-88-66-88.
- **Credentials placement** — the Workers Builds build variables (the
  same place as `DEPLOY_SSH_KEY`, see "Workers Builds" above), one set
  per environment (store the passwords as secrets):

  | Variable                   | Production (prod stack)                          | Preview (branch stacks)              |
  | -------------------------- | ------------------------------------------------ | ------------------------------------ |
  | `MYGLS_HU_ACCOUNT_ID`      | `100021942` (the GLS client number)              | — never                              |
  | `MYGLS_HU_EMAIL`           | the owner's MyGLS login email                    | — never                              |
  | `MYGLS_HU_PASSWORD`        | the owner's MyGLS password (secret)              | — never                              |
  | `MYGLS_SK_ACCOUNT_ID`      | the GLS Slovakia client number (optional)        | — never                              |
  | `MYGLS_SK_EMAIL`           | the SK account's MyGLS login email (optional)    | — never                              |
  | `MYGLS_SK_PASSWORD`        | the SK account's password (secret, optional)     | — never                              |
  | `TEST_MYGLS_HU_ACCOUNT_ID` | —                                                | the test account's client number     |
  | `TEST_MYGLS_HU_EMAIL`      | —                                                | the test account's login             |
  | `TEST_MYGLS_HU_PASSWORD`   | —                                                | the test account's password (secret) |
  | `TEST_MYGLS_SK_ACCOUNT_ID` | —                                                | the SK test account's client number  |
  | `TEST_MYGLS_SK_EMAIL`      | —                                                | the SK test account's login          |
  | `TEST_MYGLS_SK_PASSWORD`   | —                                                | the SK test account's password       |
  | `GLS_LABEL_FORMAT`         | optional: `A4_2x2` (default), `A4_4x1`, `Thermo` | optional, same values                |

  The deploy carries them into the stack's `.env.cloudflare` (allowlisted
  per stack, so a preview never receives the live account); the SK
  variables ride the same allowlists and are simply absent until set. A
  prod deploy without the three `MYGLS_HU_*` variables stops before
  touching the box, and the prod backend refuses to boot without them.
  Previews without the `TEST_*` set run the in-process fake. Values may not
  contain a single quote or a line break. The live password is the owner's
  MyGLS web password: when she changes it in MyGLS, update the variable and
  redeploy, or label creation fails until then. Locally, put the
  `TEST_MYGLS_HU_*` and `TEST_MYGLS_SK_*` sets in `backend/.env` (see
  `backend/.env.example`); the live sets never belong there —
  non-production never reads them.

## Barion payments

- **Contract:** Barion merchant account. Live-shop registration is
  human-gated (unverified accounts carry limits until full KYC); the
  sandbox is self-serve at `api.test.barion.com`. The owner's login is
  currently blocked by 2FA (regaining access is the first go-live step).
- **API:** the Barion Smart Gateway — verified claim-by-claim in
  [barion-api.md](barion-api.md), design in
  [ADR 0021](adr/0021-barion-payment-integration.md). The backend's
  callback (`/payments/barion/callback`) and per-payment RedirectUrl
  need no Barion-side URL configuration beyond the shop's registered
  primary domain.
- **Environments:** sandbox (`secure.test.barion.com` /
  `api.test.barion.com`) and live are completely separate — POSKeys are
  per-environment and do **not** carry over. Copy the live POSKey only
  after the shop registration is approved.
- **Credentials placement** (Workers Builds build variables; carried
  into the stack's `.env.cloudflare` per stack):

  | Variable                  | Production (prod stack)     | Preview (branch stacks) |
  | ------------------------- | --------------------------- | ----------------------- |
  | `BARION_POS_KEY`          | the live shop's POSKey      | — never                 |
  | `BARION_PAYEE_EMAIL`      | the shop's own wallet email | — never                 |
  | `TEST_BARION_POS_KEY`     | —                           | the sandbox POSKey      |
  | `TEST_BARION_PAYEE_EMAIL` | —                           | the sandbox payee email |

  The URL origins are derived, never set: `PUBLIC_API_URL` comes from
  the `PUBLIC_VENDURE_API_URL` build variable (prod) / the branch slug
  (preview), `BARION_REDIRECT_BASE` from `SITE_URL` (prod) / the preview
  URL (written by `deploy-backend.ts`). Setting them by hand is a
  mistake — they would desync from the actual hosts.

- **Degraded modes:** production without `BARION_*` boots with the
  Barion method seeded **disabled** (orders place; payment intents are
  refused); preview/local without the `TEST_*` set runs the in-process
  fake. A live payment can only start with both keys set.
- **Account-side settings (live shop):** Payee = the shop's **own**
  wallet (a different Payee silently becomes a "sharing economy"
  payment); logo + price package during registration (fees are
  package-based, deducted from the wallet); the primary domain
  registered (the second domain needs nothing — RedirectUrl echoes the
  buyer's starting origin); Barion's **additional GT&C for the Pixel**
  accepted and the **privacy notice covering the Pixel before** the
  shop is submitted for approval; the site's T&C covering Barion
  payment (staff check); wallet top-up from the business bank account
  (card top-up doesn't count).
- **Quirks:** callbacks require **TLS 1.2** (TLS 1.3 not supported by
  Barion yet); PaymentState re-queries for the same payment more than
  once per 5 s return 429; the callback is a signal only — the state is
  always re-queried; refunds draw from the wallet balance
  (`TooLowBalanceToMakeRefund`) and card refunds can take up to 30 days
  to reach the buyer; HMAC request/callback signing is opt-in — an
  explicit go-live decision, not a default.

## Számlázz.hu invoicing

- **Contract:** a Számlázz.hu account per environment (a test account
  with **tesztüzem on** exists for previews; the live account issues the
  legal documents). No bank account is needed on the test account.
- **API:** Számla Agent (one multipart POST per document) — verified
  reference in [szamlazz-api.md](szamlazz-api.md), design in
  [ADR 0021](adr/0021-barion-payment-integration.md).
- **Credentials placement** (Workers Builds build variables; carried
  into the stack's `.env.cloudflare` per stack):

  | Variable                       | Production (prod stack)                                  | Preview (branch stacks)        |
  | ------------------------------ | -------------------------------------------------------- | ------------------------------ |
  | `SZAMLAZZ_AGENT_KEY`           | the live account's Agent kulcs (42 chars)                | — never                        |
  | `SZAMLAZZ_INVOICE_PREFIX`      | the live account's registered prefix (not `BAB`)         | — never                        |
  | `SZAMLAZZ_IPN_TOKEN`           | a self-generated secret (e.g. `openssl rand -hex 24`)    | — never                        |
  | `TEST_SZAMLAZZ_AGENT_KEY`      | —                                                        | the test account's Agent kulcs |
  | `TEST_SZAMLAZZ_INVOICE_PREFIX` | —                                                        | `BAB` (the test account's)     |
  | `TEST_SZAMLAZZ_IPN_TOKEN`      | —                                                        | a self-generated secret        |
  | `SZAMLAZZ_IPN_IP_HEADER`       | `X-Forwarded-For` (set in the stack's `.env` on the box) | same                           |
  | `SZAMLAZZ_IPN_IPS`             | optional CSV override of the sender IPs                  | optional                       |

  The Agent key is generated on the account's Vezérlőpult, bottom,
  "Számla Agent kulcsok" block (42 lowercase characters, revocable). The
  IPN token is never issued by Számlázz — it is invented by us and
  pasted into the registered IPN URL.

- **Account-side settings (both accounts):**
  - Register the account's invoice prefix (Beállítások / Előtagok, type
    Számlaszám előtag) and set it as the account's `…_INVOICE_PREFIX`
    variable — an unregistered prefix fails with **error 202**.
    Számlázz.hu does not let two accounts share a prefix: the test
    account keeps **`BAB`** (it issued test documents with it, so it
    cannot be deleted there); the live account registers its own.
  - **"Díjbekérő automatikus számlázása" (account-level) OFF** — the
    backend issues every document itself; an auto-issued invoice would
    double-invoice. (The same-named per-prefix dropdown is inert while
    the account switch is off.)
  - **"Díjbekérő automatikus törlése" OFF** — when on, Számlázz.hu
    deletes a díjbekérő as soon as AutoKassza records a payment on it;
    the backend's IPN re-query and reconciliation sweep look the
    díjbekérő up by its number, so a deleted one leaves the transfer
    unrecorded. A transfer-paid díjbekérő also stays as the owner's
    record of the pairing; the backend deletes the díjbekérő an order
    no longer owes itself (the order-lifecycle spec).
  - **"Rendelésszám ismétlődése tiltása" ON** — the Agent-side
    idempotency guard (errors 71/152).
  - The **NAV technical user** connected once — Online Számla reporting
    then rides Számlázz.hu; the backend never submits to NAV.
  - **"Engedélyezem az online fizetési módot" unchecked** on the prefix
    — Számlázz's own payment path would compete with Barion.
  - **IPN URL registered** (Fiók beállítások / Számlázás alapadatok):
    `https://<PUBLIC_API_URL>/payments/szamlazz/ipn/<IPN token>` — one
    URL per account, so per-preview live-IPN testing re-points it;
    production registers `https://api.babasarok.net/payments/szamlazz/ipn/<token>` permanently.
  - Optional: `szlahu_kifizdat` (payment dates on the IPN) activated
    via customer support — the reconciliation sweep covers its absence.
- **Quirks:** the test account limits how many documents the Agent issues
  in a few minutes (error 167, "próbálkozz újra pár perc múlva"; never on a
  live account) — the backend retries it, like maintenance (error 1),
  `SZAMLAZZ_RETRY_DELAY_SECONDS` (default 120) × the attempt apart; the IPN POST is unsigned — trust is
  the URL token, the sender-IP allowlist (3.73.214.98, 3.76.149.232,
  18.153.156.51, overridable via `SZAMLAZZ_IPN_IPS`) and the re-query;
  the receiver must always answer 200 (a non-200 drops the IPN
  permanently — Számlázz only retries connection failures); the API
  hosts are DNS-only (no Cloudflare proxy) behind the box's Caddy, so the
  socket IP is Caddy's, hence `SZAMLAZZ_IPN_IP_HEADER=X-Forwarded-For`
  (Caddy sets it to the real sender and ignores a client-sent value).

## Retired / rejected (kept so nobody re-proposes them)

- **Web3Forms** — order/quote email form service, replaced by Vendure (ADR to
  supersede 0001 pending in the phase-2b sweep). No account should remain
  active; `fabformURL`/web3forms mentions in content are leftovers to clean.
- **Self-hosted postfix/DKIM on the box** — rejected: SMTP ports blocked,
  deliverability burden. No `mail` DNS records, no PTR requirement.
- **SMTP2GO/Mailgun** — alternatives considered 2026-10-25 for the same mail
  decision; Cloudflare Email Sending won.
- **Test stack** (`api-test.babasarok.net`) — retired; previews replaced it.
