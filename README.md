# Babasarok website

Marketing and webshop site for Babasarok, built with **Astro** + **Svelte
islands**, styled with **Tailwind CSS 4**, backed by **Vendure** (catalog,
orders, payments, dashboard), and edited through **TinaCMS** for non-catalog
editorial content.

The site is **static and build-time-first**: pages are pre-rendered to HTML and
client-side JavaScript is limited to Svelte islands (catalog views, product
configurator, basket, checkout, and consent banner).

## Tech stack

| Concern       | Technology                                                        |
| ------------- | ----------------------------------------------------------------- |
| Framework     | Astro 7 (`output: "static"`)                                      |
| Interactivity | Svelte 5 islands (runes), hydrated only where needed              |
| Styling       | Tailwind CSS 4 (`@theme` tokens in `src/styles/global.css`)       |
| Shop backend  | Vendure (`backend/`, Postgres, custom plugins, dashboard)         |
| Editorial CMS | TinaCMS (Tina Cloud in prod, `--local` in dev/CI) — non-catalog   |
| Images        | `astro:assets` + `sharp`, responsive `constrained` layout         |
| Tests         | Vitest (unit & backend integration), Playwright (hydration & E2E) |

## Getting started

This repo is **pnpm-managed** (pnpm ≥ 12, `pnpm-workspace.yaml` with the
`backend` workspace). Do not use `npm install` or `npm ci`.

Install dependencies:

```sh
pnpm install
```

Run the full local stack (Postgres, Vendure API, dashboard, Tina backend on
`:4001`, and Astro on `:4321`):

```sh
pnpm run dev
```

For site/editorial work without booting Postgres or Vendure:

```sh
pnpm run dev:tina
```

Open <http://localhost:4321> for the site, <http://localhost:4321/admin> for
the Tina editor, and <http://localhost:4321/dashboard> for the Vendure
dashboard.

## Scripts

### Site & workspace (root `package.json`)

| Command                        | What it does                                              |
| ------------------------------ | --------------------------------------------------------- |
| `pnpm run dev`                 | Postgres + Vendure + dashboard + Tina + Astro dev server  |
| `pnpm run dev:tina`            | Tina + Astro dev server only                              |
| `pnpm run build`               | Production build (talks to Tina Cloud — needs creds)      |
| `pnpm run build:local`         | Self-contained build, no Tina Cloud creds needed          |
| `pnpm run preview`             | Serve the built `dist/` locally                           |
| `pnpm run check`               | `astro check` + `sv check` (type/diagnostics)             |
| `pnpm run lint`                | ESLint                                                    |
| `pnpm run lint:style`          | Stylelint                                                 |
| `pnpm run format`              | Prettier (write)                                          |
| `pnpm test`                    | Vitest unit tests (`vitest run`)                          |
| `pnpm run test:watch`          | Vitest in watch mode                                      |
| `pnpm run test:hydration`      | Playwright island-hydration tests (needs a `dist/` build) |
| `pnpm run test:dashboard-e2e`  | Playwright Vendure dashboard E2E tests                    |
| `pnpm run test:checkout-e2e`   | Playwright checkout E2E tests                             |
| `pnpm run test:dist-tina-urls` | Guard: fail if any Tina Cloud URL leaked into `dist/`     |

### Backend (`backend/package.json`, run with `pnpm -C backend run <script>`)

| Command            | What it does                                               |
| ------------------ | ---------------------------------------------------------- |
| `dev`              | Compile, run migrations, and watch Vendure server + worker |
| `dashboard`        | Dashboard Vite dev server                                  |
| `dashboard:build`  | Build the Vendure dashboard bundle                         |
| `build`            | Compile TypeScript (`tsc -b`)                              |
| `migrate`          | Run pending database migrations                            |
| `check`            | Type-check backend, scripts, and integration tests         |
| `check:dashboard`  | Type-check dashboard extensions                            |
| `test`             | Backend Vitest unit tests                                  |
| `test:integration` | Backend integration tests against Postgres                 |

## Project structure

```
src/
  layouts/      # Base.astro – HTML shell (SEO/OG, fonts, Header/Footer)
  pages/        # Routes (index, contact, product, material, blog, checkout, …)
  components/
    blocks/     # Page sections (Hero, Service, About, Product, Blog, Header, Footer)
    blocks/configurator/  # Configurator product order island
    blocks/ready-made/    # Ready-made product order block
    blocks/checkout/      # Native Vendure checkout wizard
    ui/         # Reusable presentational components
  lib/          # Config loader, Vendure catalog/basket/configurator logic, tracking
  content/      # Tina-managed Markdown/JSON editorial content
  styles/       # global.css (@theme tokens), base/prose/theme css
backend/
  src/
    plugins/    # Custom Vendure plugins (catalog, pricing, payments, GLS, audit, …)
    dashboard/  # Custom Vendure dashboard extensions
    shared/     # Shared pure pricing, product-definition, currency, and refusal logic
    migrations/ # Versioned TypeORM migrations
  integration/  # Backend integration tests against Postgres
tina/           # Tina schema (collections/*.ts) + config + generated client
scripts/test/   # Build-output guard scripts
tests/          # Playwright hydration, checkout, and dashboard E2E tests
docs/           # Architecture, roadmap, behavior specs, and ADRs
```

## Content editing

- **Catalog & orders** live in Vendure and are managed in the dashboard at
  `/dashboard`.
- **Editorial content** (site config, landing sections, blog/reference posts,
  contact, privacy, terms, checkout copy) lives under `src/content/**` as
  Markdown/JSON and is edited through the Tina admin at `/admin`. Astro content
  collections (`src/content.config.ts`) read these files at build time with
  `astro:assets` `<Image>` optimization; `src/lib/config.ts` reads global site
  config through the Tina client.

## Gotchas

- **Use `pnpm install`.** Build-script approvals are pre-listed in
  `pnpm-workspace.yaml` (`allowBuilds`), and Vendure patches live under
  `patches/`. Running `npm install` or `npm ci` creates a stale lockfile.
- **`pnpm run build` needs Tina Cloud credentials** (`TINA_CMS_CLIENT_ID`,
  `TINA_CMS_CLIENT_TOKEN`). Use `pnpm run build:local` for a cred-free local
  build.
- **Dev requires the Tina backend.** Plain `astro dev` can't reach Tina
  (`:4001`); use `pnpm run dev` or `pnpm run dev:tina`.

## Documentation

- [AGENTS.md](AGENTS.md) — core values, conventions, and tooling for contributors
  and AI agents.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture deep-dive and
  improvement backlog.
- [docs/roadmap.md](docs/roadmap.md) — shop platform roadmap and epic status.
- [docs/specs/](docs/specs/) — normative behavior specs, one file per
  capability.
- [docs/adr/](docs/adr/) — architectural decision records.
