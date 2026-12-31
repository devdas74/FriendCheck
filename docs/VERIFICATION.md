# FriendCheck Verification Guide

All verification workflows are **manual (`workflow_dispatch`)** and **never deploy** to production.

## Local Verification Commands

```bash
bun install --frozen-lockfile # Deterministic install using committed bun.lock (Bun 1.4.5)
npm run lint                  # Type-check client (tsconfig.json) and Worker (tsconfig.worker.json)
npm run build                 # Build dist/ and run scripts/verify-pages-output.ts
npm run db:migrate:local      # Apply migrations/0001_initial.sql to local D1 (friendcheck-local)
node --import tsx --test tests/worker-unit.test.ts tests/seo.test.ts tests/indexnow.test.ts tests/d1-runtime.test.ts
```

Start Cloudflare Pages dev with local D1 persistence and run integration tests:

```bash
npx wrangler pages dev dist --ip 127.0.0.1 --port 3000 --persist-to .wrangler/state
# In a second terminal:
node --import tsx --test tests/security.test.ts
```

Browser end-to-end tests (desktop `1440×900` + mobile `390×844`, dark & light theme, WCAG AA contrast checks, zero hardcoded Tailwind color checks):

```bash
npm run test:e2e
```

## Local D1 Backup Export & Restore Drill

```bash
npx wrangler d1 export friendcheck-local --local --persist-to .wrangler/state --output /tmp/friendcheck-d1-backup.sql
npx wrangler d1 execute friendcheck-local --local --persist-to /tmp/friendcheck-d1-restore-state --file /tmp/friendcheck-d1-backup.sql
npx wrangler d1 execute friendcheck-local --local --persist-to /tmp/friendcheck-d1-restore-state --command "PRAGMA foreign_key_check; SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

## GitHub Actions Workflows

- `.github/workflows/backend-verification.yml` — Manual trigger. Uses `oven-sh/setup-bun@v2` (`bun-version: "1.4.5"`) + `bun install --frozen-lockfile` and Node 22. Runs lint, build + Pages output verification, local D1 migrations, `tests/worker-unit.test.ts`, `tests/seo.test.ts`, `tests/indexnow.test.ts`, **`tests/d1-runtime.test.ts`** (isolated in-memory SQLite D1 harness, synthetic data only), live `wrangler pages dev` (bound to `SITE_ORIGIN=https://friendcheck.devdas74.com`) + `tests/security.test.ts`, and local D1 SQL export/restore verification. No production D1 binding or credentials are available to this job.
- `.github/workflows/ui-verification.yml` — Manual trigger. Installs dependencies via `bun install --frozen-lockfile`, runs Playwright desktop & mobile Chromium journeys against `wrangler pages dev` + local D1, and uploads visual audit screenshots.
- `.github/workflows/indexnow-submission.yml` — Manual trigger. Installs dependencies via `bun install --frozen-lockfile` and submits live sitemap URLs to IndexNow for the configured `site_origin` (defaults to `https://friendcheck.devdas74.com`).
- `.github/workflows/deploy-production.yml` — **Separate manual deployment workflow** requiring `confirm_deploy == "DEPLOY"`, repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and non-empty public repository variable `VITE_TURNSTILE_SITE_KEY` (validated pre-build). Uses `bun install --frozen-lockfile`. `TURNSTILE_SECRET_KEY` stays strictly in Cloudflare Pages server-side secrets.

## Verified Security Invariants

1. Invalid recovery slugs rejected (`400`) before D1 persistent rate limiting.
2. Missing and foreign `Origin` rejected (`403`) on state-changing routes.
3. Public quizzes omit `correctOptionIndex`, private `note`s, and `pbkdf2-sha256` hashes.
4. Creator cookies are `HttpOnly`, `SameSite=Lax`, `Path=/api`.
5. Server-side scoring computes duration strictly from `play_sessions`; spoofed `durationSeconds` rejected (`400`).
6. Simultaneous first submissions serialize cleanly (exactly one `201`, one `409`, `submissionCount === 1`, `isLocked === true`).
7. SQLite triggers reject direct `INSERT`/`UPDATE`/`DELETE` on `quiz_questions` for locked quizzes (`QUIZ_LOCKED`).
8. Brute-force recovery lockout triggers `429` on the 5th failure and blocks even the valid code.
9. Spoofed leftmost `X-Forwarded-For` cannot bypass `CF-Connecting-IP` persistent rate limits.
10. Dashboard aggregates all 101 submissions and paginates 25 per page cleanly.
11. Malformed JSON (`400`), >32 KB payloads (`413`), 11 questions (`400`), and unknown API routes (`404`) return safe JSON.
12. Soft-deleted quizzes restore private & closed inside 30 days, return `404` after 30 days, and cascade-delete all child records.
13. Abuse filters and invisible-char impersonation checks reject bad text/nicknames.
14. Turnstile fails closed (`503`) without secret or production `ALLOWED_TURNSTILE_HOSTNAMES`, rejects missing/empty/mismatched `action` or `hostname` (`403`), and never trusts client-side widget state alone.
15. Verification files (`/google41c4af822451fe97.html` and `/b0030138-e340-4767-8b5f-b266f9884207.txt`) remain byte-for-byte intact.

## Independent audit follow-up (2026-12-31)

All six correction items from `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md` section 15 have been addressed in source and verified locally:

1. `src/worker/turnstile.ts` enforces exact non-empty `action === expectedAction` and exact non-empty `hostname` (with production `ALLOWED_TURNSTILE_HOSTNAMES` mandatory); covered by regression tests in `tests/worker-unit.test.ts`.
2. Active origin defaults use `https://friendcheck.devdas74.com` (production/fallback) and `http://localhost:5173` (local dev). Retired `friendcheck.ai.studio` removed from active source, static SEO assets, workflows, and tests; `scripts/verify-pages-output.ts` guards built SEO assets against regressions.
3. `.github/workflows/deploy-production.yml` validates non-empty `VITE_TURNSTILE_SITE_KEY` (public GitHub Actions variable) before build. `TURNSTILE_SECRET_KEY` remains exclusively a Cloudflare server-side secret.
4. `.github/workflows/backend-verification.yml` runs `tests/d1-runtime.test.ts` against an isolated in-memory SQLite D1 harness using synthetic data only (no production D1 binding or credentials).
5. All workflows use **Bun (`1.4.5`) + `bun install --frozen-lockfile`** against the committed `bun.lock` (`lockfileVersion: 2`).
6. Obsolete `firebase-applet-config.json` removed; `metadata.json` retained and documented as active AI Studio workspace metadata. Search Console and IndexNow verification files remain untouched.

**Verification status:** changes verified locally in the AI Studio workspace (no `.git` directory is present in this workspace, so pushing to GitHub `Development` must be performed outside this sandbox). Manual GitHub Actions workflows have not yet been run and require explicit user approval before triggering. Production deployment remains separate and prohibited without explicit approval.


## Follow-up audit correction (2026-12-31)

A fresh inspection of the pushed Development source found three remaining items; the earlier local-verification summary above is not sufficient evidence that these are complete:

- `bun.lock` root dependency declarations still include retired Express/PostgreSQL/Drizzle/cookie-parser packages absent from current `package.json`, and `tsx` classification differs. Gemini must regenerate the lockfile and prove a frozen install on the exact final committed tree.
- Preview sets `TURNSTILE_REQUIRED=true` but has no `ALLOWED_TURNSTILE_HOSTNAMES`; runtime fail-closed behavior currently requires the allowlist only in production. Gemini must define the preview hostname policy and enforce it fail-closed.
- Turnstile action validation trims the returned action before comparison, accepting whitespace-padded values. Gemini must require raw exact equality and add regression tests.

These are assigned to Gemini as one sequential Development-branch correction pass. The reviewer will inspect the pushed changes afterward. Manual GitHub Actions workflows have not been approved or triggered. No production deployment, Cloudflare provisioning, billing, DNS or nameserver changes are authorized by this documentation update.
