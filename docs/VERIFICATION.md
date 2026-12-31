# FriendCheck Verification Guide

All verification workflows are **manual (`workflow_dispatch`)** and **never deploy** to production.

## Local Verification Commands

```bash
npm run lint                 # Type-check client (tsconfig.json) and Worker (tsconfig.worker.json)
npm run build                # Build dist/ and run scripts/verify-pages-output.ts
npm run db:migrate:local     # Apply migrations/0001_initial.sql to local D1 (friendcheck-local)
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

- `.github/workflows/backend-verification.yml` — Manual trigger. Runs lint, build + Pages output verification, local D1 migrations, selected worker/security tests, live `wrangler pages dev` + D1 checks, and SQL export/restore verification. **Audit finding:** the current workflow omits `tests/d1-runtime.test.ts`; Gemini must add it before this guide can describe the full D1 runtime suite as CI-covered.
- `.github/workflows/ui-verification.yml` — Manual trigger. Runs Playwright desktop & mobile Chromium journeys against `wrangler pages dev` + local D1 and uploads visual audit screenshots.
- `.github/workflows/indexnow-submission.yml` — Manual trigger. Submits live sitemap URLs to IndexNow for the configured `site_origin`.
- `.github/workflows/deploy-production.yml` — **Separate manual deployment workflow** requiring `confirm_deploy == "DEPLOY"` plus `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets.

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
14. Turnstile fails closed (`503`) without secret in enforced environments and validates token, `action`, and `hostname`.
15. Verification files (`/google41c4af822451fe97.html` and `/b0030138-e340-4767-8b5f-b266f9884207.txt`) remain byte-for-byte intact.


## Independent audit follow-up (2026-12-31)

The initial source audit identified a mismatch between the verification guide and actual backend workflow coverage. In particular, `tests/d1-runtime.test.ts` is not currently invoked by `.github/workflows/backend-verification.yml`. The correction pass must add it, and the workflow log must demonstrate execution against local/test D1 with synthetic data only.

The repository currently has `bun.lock`, while the verification workflows use `npm install --no-package-lock`. Gemini must choose the package manager/lockfile as part of the correction pass and use a frozen/immutable install in CI. Update this guide's commands to match the final chosen package manager after that change; do not assume npm or Bun until the manifest and lockfile are reconciled.

Other correction gates are documented in `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md` section 15:
- mandatory exact Turnstile action and hostname validation;
- canonical production/local origin configuration with no active retired AI Studio hostname;
- deployment preflight requiring non-empty `VITE_TURNSTILE_SITE_KEY`, while the Turnstile Secret Key remains server-side only;
- obsolete Firebase/AI Studio artifact audit.

**Verification status:** the new manual backend and UI workflows have not yet been run against the current rewrite. Do not treat Gemini's local verification statements as independently verified GitHub Actions results. Run manual workflows only after the correction pass and explicit user approval. Production deployment remains separate and prohibited without explicit approval.
