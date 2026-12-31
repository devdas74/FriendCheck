# FriendCheck Architecture (Cloudflare Free Tier)

## 1. Runtime Topology

| Layer               | Technology                                | Rationale                                                                                                            |
| ------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Static SPA & Assets | Cloudflare Pages Free (`dist/`)           | Unlimited free static bandwidth; static files bypass Functions via `public/_routes.json`.                            |
| API & Dynamic SEO   | Cloudflare Pages Functions (`functions/`) | Handles `/api/*`, `/sitemap.xml`, and `/quizzes/:slug/` within Workers Free limits (100k requests/day account-wide). |
| Database            | Cloudflare D1 (SQLite)                    | Free serverless SQL with ACID batch execution, foreign-key cascades, and triggers (`migrations/0001_initial.sql`).   |
| Bot Protection      | Cloudflare Turnstile Free                 | Protects quiz publish, final attempt submit, recovery unlock, and deleted-quiz restore.                              |

The prior Express 5 + PostgreSQL (`drizzle-orm` / Cloud SQL) backend has been completely removed so only one production backend exists.

## 2. Directory Layout

- `src/` — React 19 frontend, semantic CSS design tokens (`src/index.css`), and `TurnstileWidget.tsx`.
- `src/shared/` — Runtime-neutral pure modules shared by client, scripts, and Workers (`validation.ts`, `seo.ts`, `indexnow.ts`).
- `src/worker/` — Workers runtime helpers (`env.ts`, `crypto.ts`, `http.ts`, `rateLimit.ts`, `turnstile.ts`, `indexnow.ts`, `quizService.ts`, `seoHandler.ts`).
- `functions/` — Cloudflare Pages Functions file-based routes (`_middleware.ts`, `sitemap.xml.ts`, `quizzes/[slug].ts`, `quizzes/[slug]/index.ts`, `api/**`).
- `migrations/0001_initial.sql` — Authoritative SQLite D1 schema, constraints, indexes, and concurrency triggers.
- `scripts/verify-pages-output.ts` — Post-build gate validating `_routes.json`, `_headers`, Google Search Console & IndexNow verification files, SEO assets, 1200×630 PNG, and client bundle secret scan.
- `scripts/submit-indexnow.ts` — Manual sitemap URL submission utility supporting `SITE_ORIGIN`.

## 3. Cryptography & KDF Choice (PBKDF2 vs `scrypt`)

- Cloudflare Workers Web Crypto enforces a maximum of **100,000 PBKDF2 iterations**.
- FriendCheck hashes creator recovery codes with **PBKDF2-HMAC-SHA256** (`100,000` iterations, 16-byte random salt, 32-byte derived key, constant-time byte comparison), staying well inside Workers Free's 10 ms CPU budget.
- Brute-force resistance is layered with:
  1. 60-bit unbiased rejection-sampled recovery codes (`FC-XXXX-XXXX-XXXX`).
  2. Persistent D1-backed lockout (5 consecutive failures lock the quiz for 15 minutes; even the valid code receives `429`).
  3. Persistent IP+slug rate limiting (`CF-Connecting-IP` only, never leftmost `X-Forwarded-For`).
  4. Cloudflare Turnstile verification (`action: "recovery_unlock"` / `"restore_quiz"`).
- Legacy `scrypt:` hashes fail closed cleanly (`verifyRecoveryCode` returns `false`).
- Browser session tokens (`fc_creator` and `fc_participant`) are opaque 256-bit tokens stored as `HttpOnly`, `SameSite=Lax`, `Path=/api` cookies (`Secure` on HTTPS) and persisted only as SHA-256 hex hashes.

## 4. Database Schema, Atomicity & Triggers

`migrations/0001_initial.sql` defines 7 tables (`quizzes`, `quiz_questions`, `creator_sessions`, `play_sessions`, `attempts`, `attempt_answers`, `rate_limits`), 14 indexes, epoch-millisecond `INTEGER` timestamps, `CHECK` constraints, `json_valid(options)`, and `ON DELETE CASCADE`.

Because D1 `db.batch()` rolls back only when a statement throws (not on `changes === 0`), **5 SQLite triggers** enforce critical invariants at the database layer across concurrent isolates:

- `quiz_questions_lock_insert`, `quiz_questions_lock_update`, `quiz_questions_lock_delete` — raise `ABORT, 'QUIZ_LOCKED'` if `deleted_at IS NULL AND (is_locked = 1 OR submission_count > 0)`.
- `attempts_require_open_quiz` — blocks attempts on closed/deleted quizzes.
- `attempts_require_play_session` — enforces server-issued play sessions for duration integrity.

## 5. Free-Tier Quota Protection

- `public/_routes.json` routes only `["/api/*", "/sitemap.xml", "/quizzes/*"]` to Pages Functions. Homepage `/`, `/guides/*`, `/assets/*`, `robots.txt`, and verification files consume **0 Workers invocations**.
- Public read APIs use bounded per-isolate rate limiting (`enforceReadRateLimit`) so casual browsing does not burn D1 Free's 100k/day row-write quota.
- Write/auth endpoints use persistent fail-closed D1 rate limiting (`enforcePersistentRateLimit`), returning `503` + `Retry-After: 30` if D1 fails.
- Opportunistic expired-quiz purge and expired rate-limit cleanup run via `context.waitUntil(...)` at most once every 5 minutes per isolate.

## 6. Legacy `/?quiz=` SEO Tradeoff

To protect the 100k/day Workers Free request quota, `/` is intentionally excluded from `_routes.json`:

- Raw crawlers visiting legacy `/?quiz=<private>` receive the static homepage HTML (no private title, question, or description ever leaks).
- Client-side `src/App.tsx` injects `<meta name="robots" content="noindex, nofollow">` whenever `?quiz=` is present.
- Canonical public share links use `/quizzes/<slug>/`, which hits Pages Functions for dynamic metadata, `noindex, follow` on closed quizzes or `?manage=1`, and plain `404` (`X-Robots-Tag: noindex, nofollow`) for private/deleted quizzes.

## 7. Security & Origin Enforcement

- State-changing endpoints enforce `verifySameOrigin` (requires matching `Origin`, or same-origin `Referer` fallback).
- Trusted IP extraction (`getTrustedClientIp`) reads `CF-Connecting-IP` exclusively and ignores spoofable `X-Forwarded-For`.
- Strict JSON body cap (`MAX_JSON_BODY_BYTES = 32 KB`) returns `413`; malformed JSON returns `400`.
- Strict Zod schemas reject extra fields such as client-spoofed `durationSeconds`.
- Turnstile verification checks `success === true`, raw exact `typeof data.action === "string" && data.action === expectedAction` (no trimming or normalization), and exact non-empty `hostname` against a mandatory non-wildcard `ALLOWED_TURNSTILE_HOSTNAMES` allowlist. Fails closed (`503` if `TURNSTILE_SECRET_KEY` or `ALLOWED_TURNSTILE_HOSTNAMES` is missing/wildcard in any enforced environment — `preview`, `production`, `TURNSTILE_REQUIRED=true`, or secret set — or if Siteverify is unreachable; `403` for missing/empty/whitespace-padded/mismatched `action` or `hostname`).
- Response security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, CSP allowing Turnstile & Google Fonts, `Cache-Control: no-store` on `/api/*`) are set both in `public/_headers` and `functions/_middleware.ts`.

## 8. Data Retention & Backups

- Soft-deleted quizzes are hidden immediately, closed, and recoverable strictly within **30 days** (`DELETED_QUIZ_RECOVERY_MS`) using the original recovery code. Restored quizzes always return **private (`is_public = 0`) and closed (`is_closed = 1`)**.
- After 30 days, bounded purge jobs delete expired quizzes and cascade-delete all linked child rows.
- Cloudflare D1 Free includes **7-day Time Travel** snapshots (no automated external backups). Periodic manual SQL exports (`npm run db:export:prod`) are recommended before schema migrations or major changes. Never commit SQL exports.
- Live-database deletion does not immediately erase existing Time Travel snapshots or manual exports.

## 9. Environments & Domain Plan

| Environment                         | D1 Binding Name       | `SITE_ORIGIN`                      | Turnstile / `ALLOWED_TURNSTILE_HOSTNAMES`                                              |
| ----------------------------------- | --------------------- | ---------------------------------- | -------------------------------------------------------------------------------------- |
| Local dev (`wrangler.toml` default) | `friendcheck-local`   | `http://localhost:5173`            | Off unless key set (explicit non-wildcard allowlist required if secret set)            |
| Preview (`[env.preview]`)           | `friendcheck-preview` | `https://friendcheck.devdas74.com` | Required (`true`), exact allowlist: `development.friendcheck.pages.dev` (no wildcards) |
| Production (`[env.production]`)     | `friendcheck-prod`    | `https://friendcheck.devdas74.com` | Required (`true`), exact allowlist: `friendcheck.devdas74.com,friendcheck.pages.dev`   |

- Preview hostname policy: exact match only against the Cloudflare Pages branch alias `development.friendcheck.pages.dev` (project `friendcheck`, branch `Development`). Ephemeral `<hash>.friendcheck.pages.dev` URLs are rejected unless an exact hostname is explicitly added for a temporary test and removed afterward.
- Production deployment (`.github/workflows/deploy-production.yml`) fails pre-build if `VITE_TURNSTILE_SITE_KEY` (GitHub Actions repository variable) is unset/blank. `TURNSTILE_SECRET_KEY` remains exclusively a Cloudflare Pages/Workers server-side secret.
- `metadata.json` is retained solely for AI Studio workspace tooling; obsolete `firebase-applet-config.json` has been removed.
- `devdas74.com` and `livestagix.devdas74.com` remain untouched.
- `friendcheck.devdas74.com` CNAME is added manually only after Cloudflare Pages project association and explicit user approval.
