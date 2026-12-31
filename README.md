# FriendCheck

Create private or public friendship quizzes, share non-expiring links, score participants strictly on the server, and inspect per-participant breakdowns without accounts or billing.

## Architecture (Free Tier)

FriendCheck runs on **Cloudflare Pages Free + Cloudflare Pages Functions (Workers runtime) + Cloudflare D1 (SQLite) + Cloudflare Turnstile Free**:

- **Static Frontend (`dist/`)**: React 19 + Vite + Tailwind CSS v4 + TypeScript. Static routes (including `/`, `/guides/*`, `/assets/*`, and verification files) bypass Pages Functions via `public/_routes.json` to preserve the Workers Free request quota.
- **API & Dynamic SEO (`functions/`)**: Cloudflare Pages Functions handle `/api/*`, `/sitemap.xml`, and `/quizzes/:slug/` only.
- **Database (`migrations/0001_initial.sql`)**: Cloudflare D1 (SQLite) with epoch-millisecond timestamps, `CHECK` constraints, `json_valid(options)`, `ON DELETE CASCADE`, 14 indexes, and 5 SQLite triggers enforcing quiz locking and submission invariants even under concurrent isolates.
- **Bot Protection (`src/worker/turnstile.ts`, `src/components/TurnstileWidget.tsx`)**: Cloudflare Turnstile Free protects quiz creation, final attempt submission, creator recovery unlock, and deleted-quiz restore. Fails closed when `TURNSTILE_REQUIRED=true` or `ENVIRONMENT=production`.

## Quick Start (Local Development)

No Cloudflare account, payment card, or remote resources are needed for local development.

```bash
npm install
npm run lint
npm run build
npm run db:migrate:local
npm run dev
```

`npm run dev` serves the built SPA, static assets, Pages Functions, and local SQLite D1 state (`.wrangler/state`) on `http://localhost:3000`.

## Scripts

- `npm run dev` — Run `wrangler pages dev dist` on port 3000 with local D1 persistence.
- `npm run dev:vite` — Run Vite frontend dev server only.
- `npm run lint` — Type-check both client (`tsconfig.json`) and Worker (`tsconfig.worker.json`).
- `npm run build` — Build frontend bundle and run `scripts/verify-pages-output.ts` (`_routes.json`, `_headers`, GSC & IndexNow verification files, SEO tags, 1200×630 PNG, client secret scan).
- `npm run db:migrate:local` — Apply `migrations/0001_initial.sql` to local D1 (`friendcheck-local`).
- `npm run db:export:local` — Export local D1 SQL backup to `.wrangler/backup-local.sql`.
- `npm test` — Run all unit, SEO, IndexNow, and real local D1 integration/security tests.
- `npm run test:e2e` — Run Playwright desktop & mobile end-to-end tests.
- `npm run indexnow:submit` — Manually submit live sitemap URLs to IndexNow (`SITE_ORIGIN` env var supported).

## Required Environment Variables & Secrets

- **Client build variable (`VITE_TURNSTILE_SITE_KEY`)**: Public Turnstile site key. Leave unset in local dev to bypass widget loading.
- **Worker vars (`wrangler.toml`)**: `ENVIRONMENT`, `SITE_ORIGIN`, `TURNSTILE_REQUIRED`, `ALLOWED_TURNSTILE_HOSTNAMES`.
- **Worker secret (`TURNSTILE_SECRET_KEY`)**: Configure via `wrangler pages secret put TURNSTILE_SECRET_KEY --project-name=friendcheck` (never commit).
- **CI deploy secrets (manual workflow only)**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

## Security & Free-Tier Guardrails

- Zero hardcoded secrets, zero billing, zero paid services.
- Public quizzes never expose `correctOptionIndex`, private `note`s, or recovery code hashes.
- Creator recovery codes are shown once and stored as salted **PBKDF2-HMAC-SHA256** hashes (100,000 iterations, Workers Web Crypto limit). See `docs/ARCHITECTURE.md` for full KDF rationale.
- Soft-deleted quizzes can only be restored with the original recovery code within 30 days and always return **private and closed**.
- Verification workflows (`.github/workflows/backend-verification.yml`, `.github/workflows/ui-verification.yml`) never deploy. Production deployment requires manual execution of `.github/workflows/deploy-production.yml` with `confirm_deploy=DEPLOY`.
- DNS and nameservers remain untouched (`friendcheck.devdas74.com` CNAME is added only after explicit approval).

## Documentation

- `docs/ARCHITECTURE.md` — System design, KDF choice, D1 atomicity, SEO tradeoff, quota protection, and backups.
- `docs/VERIFICATION.md` — Local and CI verification procedures.
- `docs/SEO.md` — Canonical routes, sitemap, crawl rules, and IndexNow.
- `IMPLEMENTATION_PLAN.md` — Approved roadmap and current execution status.
- `PRODUCT_SPEC.md` — Authoritative product requirements.
