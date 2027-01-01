# FriendCheck

Create private or public friendship quizzes, share non-expiring links, score participants strictly on the server, and inspect per-participant breakdowns without accounts or billing.

## Architecture (Free Tier)

FriendCheck runs on **Cloudflare Pages Free + Cloudflare Pages Functions (Workers runtime) + Cloudflare D1 (SQLite) + Cloudflare Turnstile Free**:

- **Static Frontend (`dist/`)**: React 19 + Vite + Tailwind CSS v4 + TypeScript. Static routes (including `/`, `/guides/*`, `/assets/*`, and verification files) bypass Pages Functions via `public/_routes.json` to preserve the Workers Free request quota.
- **API & Dynamic SEO (`functions/`)**: Cloudflare Pages Functions handle `/api/*`, `/sitemap.xml`, and `/quizzes/:slug/` only.
- **Database (`migrations/0001_initial.sql`–`migrations/0005_support_reports.sql`)**: Cloudflare D1 (SQLite). Migration `0001` defines the initial quiz schema; `0002`–`0004` add Creator Space, pairing integrity, and opt-in personal history; `0005` adds the Help & Support reports table. All are additive migrations with constraints, indexes, and triggers.
- **Bot Protection (`src/worker/turnstile.ts`, `src/components/TurnstileWidget.tsx`)**: Cloudflare Turnstile Free protects quiz creation, final attempt submission, creator recovery unlock, deleted-quiz restore, Creator Space creation, and Creator Space recovery. Fails closed whenever enforced (`TURNSTILE_REQUIRED=true`, `ENVIRONMENT` is `preview`/`production`, or `TURNSTILE_SECRET_KEY` is set) with mandatory non-wildcard `ALLOWED_TURNSTILE_HOSTNAMES` and exact raw `data.action === expectedAction` matching.

## Quick Start (Local Development)

No Cloudflare account, payment card, or remote resources are needed for local development.

```bash
bun install --frozen-lockfile
npm run lint
npm run build
npm run db:migrate:local
npm run dev
```

`bun.lock` is the single committed lockfile (`bun-version: 1.4.5`). CI uses `bun install --frozen-lockfile` so lockfile/manifest drift fails immediately.

- `npm run dev` — Run `scripts/dev-local.ts` (Vite middleware + Node 22 `node:sqlite` D1 shim serving real `functions/**` routes on port 3000, using `.wrangler/local-dev.sqlite` and default `SITE_ORIGIN=http://localhost:5173`).
- `npm run dev:pages` — Run `wrangler pages dev dist` on port 3000 with local D1 persistence (`.wrangler/state`).
- `npm run dev:vite` — Run Vite frontend dev server only.
- `npm run lint` — Type-check both client (`tsconfig.json`) and Worker (`tsconfig.worker.json`).
- `npm run build` — Build frontend bundle and run `scripts/verify-pages-output.ts` (`_routes.json`, `_headers`, GSC & IndexNow verification files, SEO tags, 1200×630 PNG, client secret scan).
- `npm run db:migrate:local` — Apply all pending migrations from the configured `migrations/` directory to local D1 (`friendcheck-local`).
- `npm run db:export:local` — Export local D1 SQL backup to `.wrangler/backup-local.sql`.
- `npm test` — Run all unit, SEO, IndexNow, and real local D1 integration/security tests.
- `npm run test:e2e` — Run Playwright desktop & mobile end-to-end tests.
- `npm run indexnow:submit` — Manually submit live sitemap URLs to IndexNow (`SITE_ORIGIN` env var supported).

## Required Environment Variables & Secrets

| Name                                            | Type / Sensitivity             | Where Configured                                                                                                                                   | Purpose                                                                                                                                                                            |
| ----------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_TURNSTILE_SITE_KEY`                       | Public build-time variable     | GitHub Actions repository variable (`vars.VITE_TURNSTILE_SITE_KEY`) / local `.env`                                                                 | Cloudflare Turnstile public Site Key. **Required before production deploy** (`.github/workflows/deploy-production.yml` fails pre-build if unset/blank).                            |
| `TURNSTILE_SECRET_KEY`                          | **Private server-side secret** | Cloudflare Pages secret (`wrangler pages secret put TURNSTILE_SECRET_KEY --project-name=friendcheck`) / local `.dev.vars`                          | Siteverify server secret. Never place in Vite vars, client bundles, Git, or CI logs.                                                                                               |
| `ENVIRONMENT`                                   | Worker var                     | `wrangler.toml`                                                                                                                                    | `"development"`, `"preview"`, or `"production"`.                                                                                                                                   |
| `SITE_ORIGIN`                                   | Worker var / script env        | `wrangler.toml` (`http://localhost:5173` local dev; `https://friendcheck.devdas74.com` preview/prod & fallback)                                    | Canonical origin for sitemap, metadata, and IndexNow URL generation.                                                                                                               |
| `TURNSTILE_REQUIRED`                            | Worker var                     | `wrangler.toml`                                                                                                                                    | `"false"` locally; `"true"` in preview/production.                                                                                                                                 |
| `ALLOWED_TURNSTILE_HOSTNAMES`                   | Worker var                     | `wrangler.toml` (`[env.preview.vars]`: `preview.friendcheck.pages.dev`; `[env.production.vars]`: `friendcheck.devdas74.com,friendcheck.pages.dev`) | Exact comma-separated allowlist (no wildcards) for Siteverify `hostname` validation. Required in every enforced environment; fails closed with `503` if missing or containing `*`. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | CI deploy secrets              | GitHub Actions repository secrets (manual deploy workflow only)                                                                                    | Direct upload authentication for `.github/workflows/deploy-production.yml`.                                                                                                        |

## Workspace Metadata Note

- `metadata.json` is legacy AI Studio workspace metadata only. It is not imported by the runtime frontend, Worker, deployment workflow, or Cloudflare build; it is not an active implementation or deployment authority.
- Legacy Firebase configuration (`firebase-applet-config.json`) has been removed because no active code, workflow, or tooling consumes it.
- Search Console (`public/google41c4af822451fe97.html`) and IndexNow (`public/b0030138-e340-4767-8b5f-b266f9884207.txt`) verification files remain untouched.

## Security & Free-Tier Guardrails

- Zero hardcoded secrets, zero billing, zero paid services.
- Public quizzes never expose `correctOptionIndex`, private `note`s, or recovery code hashes.
- Creator recovery codes are shown once and stored as salted **PBKDF2-HMAC-SHA256** hashes (100,000 iterations, Workers Web Crypto limit). See `docs/ARCHITECTURE.md` for full KDF rationale.
- Soft-deleted quizzes can only be restored with the original recovery code within 30 days and always return **private and closed**.
- Backend and UI verification workflows are manual and never deploy. `.github/workflows/deploy-production.yml` defaults to `operation=validate`; preview deployment requires `operation=deploy-preview` with `confirm_deploy=DEPLOY_PREVIEW`; production deployment requires `operation=deploy-production` with `confirm_deploy=DEPLOY_PRODUCTION_AFTER_MIGRATIONS` and all committed migrations already applied.
- Cloudflare Pages production branch is configured as `Development`. The FriendCheck custom hostname `https://friendcheck.devdas74.com` is already active. Existing apex/devdas74.com and LiveStagix DNS/nameservers must remain untouched.

## Current project status

See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) for the authoritative current Development and production status. The latest Backend and UI Verification runs passed on source SHA `bf5738a954af2e6c782a8cf84703362ce9fb22e6`; see [docs/VERIFICATION.md](docs/VERIFICATION.md) for exact run links and scope. These results do not prove that current Development is deployed to production.

Production migration, deployment, backup, and recovery facts are maintained separately in [docs/OPERATIONS.md](docs/OPERATIONS.md). Do not infer that migrations 0002–0005 are applied or that current Development is live in production.

## Project documentation

- `PRODUCT_SPEC.md` — approved product behaviour, user journeys, constraints, and open product decisions.
- `docs/PROJECT_STATUS.md` — concise authoritative current status and next checkpoint.
- `docs/MONETIZATION_PLAN.md` — staged website advertising and future monetization strategy, status, safeguards, and approval gates.
- `docs/DECISION_LOG.md` — durable product, architecture, privacy, security, and operational decisions.
- `IMPLEMENTATION_PLAN.md` — current implementation priorities and acceptance approach.
- `AI_INSTRUCTIONS.md` — mandatory AI reasoning, implementation, verification, and checkpoint rules.
- `docs/ARCHITECTURE.md` and `docs/ACCOUNTLESS_CREATOR_SPACE.md` — system and Creator Space architecture.
- `docs/OPERATIONS.md` — production deployment, migration, backup, and recovery evidence.
- `docs/VERIFICATION.md` — exact test/workflow evidence and limitations.
- `docs/SEO.md` — canonical routes, sitemap, crawl rules, and IndexNow.
- `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md` — historical implementation brief; archive only, not active instructions.
