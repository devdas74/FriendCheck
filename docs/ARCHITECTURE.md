# FriendCheck Architecture (Cloudflare Free Tier)

> **Current-state note (superseding decision 2027-01-02):** Sections describing Creator Space recovery keys, per-quiz recovery, Google Drive backup, or Drive synchronization are historical and superseded. The current approved identity and synchronization design is [ACCOUNTLESS_CREATOR_SPACE.md](ACCOUNTLESS_CREATOR_SPACE.md). This document describes Development architecture, not proof of production rollout. Current project status is in [PROJECT_STATUS.md](PROJECT_STATUS.md); exact verification evidence is in [VERIFICATION.md](VERIFICATION.md); production migration/deployment/backup facts are in [OPERATIONS.md](OPERATIONS.md). D1 is SQLite. Never infer that all committed migrations have been applied remotely.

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
  1. Approximately 59.44 bits of entropy from 12 unbiased characters selected from a 31-character alphabet (`FC-XXXX-XXXX-XXXX`); the implementation comment conservatively describes this as 59-bit.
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
- A separate scheduled Worker (`wrangler.cleanup.toml`) runs bounded expired-quiz and expired rate-limit cleanup every 15 minutes. `wrangler.cleanup.toml` now contains the production D1 database ID, but the separate Cron Worker deployment and schedule have not been verified. Pages middleware retains opportunistic cleanup as a fallback.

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
- After 30 days, bounded purge jobs delete expired quizzes and cascade-delete all linked child rows. The scheduled Worker runs every 15 minutes; each run purges at most 100 expired quizzes and 500 expired rate-limit buckets. Until that Worker is separately provisioned and deployed with the real production D1 ID, cleanup timing is not guaranteed.
- Cloudflare D1 Time Travel provides a **7-day** recovery window. It is not an independent off-account backup and may retain data after a live delete.
- Use `npm run db:export:local` for a local-only SQL export. Use `npm run db:backup:prod` for a production export encrypted locally with AES-256-GCM and a passphrase-derived key before it is written outside a private temporary directory. The passphrase is supplied through `FRIENDCHECK_BACKUP_PASSPHRASE`; never commit it or put it in shell history. Keep encrypted copies in user-controlled encrypted storage, not this repository.
- The former manual `.github/workflows/backup-production-d1.yml` workflow was removed because its only persistent destination was GitHub Artifact storage, which the user rejected. The encrypted `scripts/d1-backup.ts` CLI utility remains, but no external backup destination or retention policy is approved yet. Do not run a production migration until a user-accessible external backup and isolated restore have been verified.
- A recovery drill restores only into a separately provisioned `friendcheck-recovery-<label>` D1 database using `npm run db:restore:recovery -- <backup.sql.enc> <friendcheck-recovery-label>`. The command rejects production, preview and local targets. Inspect schema, row counts and foreign keys in the isolated recovery database. Never replace live production with a historical dump: it can predate later deletions and resurrect deleted data.
- Live-database deletion does not immediately erase existing Time Travel snapshots or encrypted backups. The 7-day manual-backup retention cap does not control Cloudflare Time Travel. Disclose this distinction in the privacy policy before launch.

### 8.1 User-owned Google Drive backup and bidirectional sync

The current approved architecture and safeguards are documented in [GOOGLE_DRIVE_BACKUP.md](GOOGLE_DRIVE_BACKUP.md).

- Google Drive stores only the user's own encrypted backup. It is not a FriendCheck server, shared database, hosting node, or service for other users. The browser is a client; production D1 remains the server-side authority for Creator Space data.
- Use a visible app-created backup folder and the narrow drive.file scope. Do not request full-Drive access or use hidden appDataFolder.
- The browser encrypts snapshots locally with the independent backup recovery code using HKDF-SHA-256 and AES-256-GCM. Google receives ciphertext only. No OAuth refresh token is persisted server-side.
- The browser checks production state when the Creator Space view opens. Full reconciliation is explicit and requires user-authorized Drive access plus the recovery code; no background sync is promised while the browser is closed.
- Reconciliation compares per-quiz revisions and the Space preferences revision, merges append-only official submissions and opted-in personal history, propagates deletion tombstones, and stops on equal-revision/different-content conflicts.
- Private/local quizzes, attempts and saved player name are merged only in the browser and encrypted to the user's Drive. They are never submitted to production.
- A device-bound D1 lease serializes cooperating sync clients. Google Drive File.version and appProperties are used for stale-write detection and read-back verification; modifiedTime alone is not used.
- Minimal deletion markers remain after acknowledgement to prevent stale backups from resurrecting deleted quizzes. Quiz content and participant rows still follow the existing 30-day recovery/purge policy.
- If the original Creator Space is lost, the user can restore into a newly created Space. Original IDs/slugs are preserved where available; collisions use replacement identities rather than overwriting other records.
- No separate production-wide backup system, server-side Drive uploader, OAuth refresh-token storage, or backup workflow is part of this architecture.

## 9. Environments & Domain Plan

| Environment                         | D1 Binding Name       | `SITE_ORIGIN`                      | Turnstile / `ALLOWED_TURNSTILE_HOSTNAMES`                                            |
| ----------------------------------- | --------------------- | ---------------------------------- | ------------------------------------------------------------------------------------ |
| Local dev (`wrangler.toml` default) | `friendcheck-local`   | `http://localhost:5173`            | Off unless key set (explicit non-wildcard allowlist required if secret set)          |
| Preview (`[env.preview]`)           | `friendcheck-preview` | `https://friendcheck.devdas74.com` | Required (`true`), exact allowlist: `preview.friendcheck.pages.dev` (no wildcards)   |
| Production (`[env.production]`)     | `friendcheck-prod`    | `https://friendcheck.devdas74.com` | Required (`true`), exact allowlist: `friendcheck.devdas74.com,friendcheck.pages.dev` |

- Preview hostname policy: exact match only against the Cloudflare Pages branch alias `preview.friendcheck.pages.dev` (project `friendcheck`, branch `preview`). Ephemeral `<hash>.friendcheck.pages.dev` URLs are rejected unless an exact hostname is explicitly added for a temporary test and removed afterward.
- `.github/workflows/deploy-production.yml` has explicit `validate`, `deploy-preview`, and `deploy-production` operations. It verifies Cloudflare Pages `production_branch` before deployment: Preview uses fixed branch `preview`; Production uses fixed branch `Development` and is blocked unless Cloudflare confirms that `Development` is the configured production branch. The workflow verifies that every committed SQL migration is recorded in the remote production `d1_migrations` table and blocks deployment if any are missing; it never applies migrations automatically. `VITE_TURNSTILE_SITE_KEY` must be non-empty; `TURNSTILE_SECRET_KEY` and `SUPPORT_ADMIN_KEY` remain Cloudflare Pages/Workers server-side secrets. Production schema changes use the separate migration workflow, which requires the user to confirm that the encrypted backup has been downloaded and verified outside GitHub.
- `metadata.json` is retained solely for AI Studio workspace tooling; obsolete `firebase-applet-config.json` has been removed.
- `devdas74.com` and `livestagix.devdas74.com` remain untouched.
- `friendcheck.devdas74.com` CNAME is added manually only after Cloudflare Pages project association and explicit user approval.

## 10. Accountless Creator Space — implemented Development baseline and remaining architecture

**Current source status (2027-01-01):** The source-level correction checkpoint `96c6349` also increments quiz revisions during soft deletion/restoration and requires revision guards for dashboard visibility/closure toggles. This closes the stale-editor path that could otherwise republish a restored quiz. A dedicated regression assertion has been added to `tests/d1-runtime.test.ts`; exact-head backend verification is pending.

**Status:** Creator Space foundation and corrective Phases 0–5 are implemented on Development. Phase 1 passed Backend Verification on `952383e`; Phases 2–5 are awaiting verification on the current head. No Creator Space production migration or rollout has occurred.

The full specification is in [ACCOUNTLESS_CREATOR_SPACE.md](ACCOUNTLESS_CREATOR_SPACE.md).

### 10.1 Ownership model

Introduce a Creator Space as the durable ownership boundary for creator-owned data. Keep these concepts separate:

- Creator Space: durable ownership identity.
- Device: one registered browser/device associated with one Space.
- Device session: an independently revocable credential for that device.
- Quiz ownership: an explicit relationship between a quiz and at most one Space.

A Creator Space identifier is not an authentication credential. Device sessions must be opaque, cryptographically random, stored only as hashes/verifiers, and enforced server-side. The client must never choose a Space identity to authorize access.

### 10.2 Additive D1 evolution

Use a new numbered migration. Do not rewrite the initial migration or destructively replace existing tables.

The logical schema needs to represent Creator Spaces, registered devices, independent device sessions, recovery-key verification, pending device-pairing challenges, Creator Space preferences, and quiz ownership. ChatGPT may choose exact table names and whether to extend existing structures or add normalized tables after inspecting the current schema.

Preserve existing quiz recovery hashes, creator_sessions, quiz/participant records, and existing recovery behavior throughout migration. Legacy quizzes remain unclaimed until their owners explicitly prove ownership and attach them. Never infer ownership of multiple quizzes from a shared browser cookie.

### 10.3 Pairing and recovery

Device pairing uses a short-lived, one-time challenge stored durably in D1. An already-authenticated device displays the requesting device details and confirmation code and must explicitly approve. The new device receives its own session only after approval and successful challenge completion.

Challenges must be resistant to guessing, replay, expiry, substitution, concurrent completion, and duplicate retries. Pairing credentials must not contain permanent sessions or recovery keys. A bounded polling strategy and manual short-code fallback should be supported.

A separate high-entropy recovery key permits recovery if all devices are lost. Store only a verifier, show it once except during deliberate rotation, and invalidate the previous key after rotation. Recovery must not silently revoke other devices.

### 10.4 Server-authoritative synchronization

D1 is authoritative for creator-owned quizzes, questions, answer keys, settings, submissions, answers, scores, leaderboards, statistics, and Creator Space preferences.

Every protected operation must authenticate the device session and verify that the requested resource belongs to its Creator Space. Keep public and participant APIs from exposing answer keys or creator-only data.

Use a version/revision strategy where concurrent edits could lose data. Stale client state must not silently overwrite newer server state. Do not add paid realtime infrastructure or aggressive polling.

Personal participant attempt history is not creator-owned participant data and must remain separate. It is synchronized only when the owner explicitly enables the Space-wide opt-in preference (default OFF); existing browser history requires preview and explicit import.

### 10.5 Migration and compatibility

- Keep per-quiz recovery codes working during transition.
- Allow explicit per-quiz claiming after ownership proof.
- Enforce one Creator Space owner per quiz.
- Make claiming atomic and idempotent.
- Do not automatically merge quizzes from a browser session.
- Import browser-local data only after explicit user consent; validate server-side, deduplicate, preserve provenance, and avoid overwriting newer data.
- Keep legacy authentication available until a separately documented deprecation decision is approved.

### 10.6 Security and operations

Extend the existing secure-cookie, same-origin, strict-validation, prepared-statement, hashed-token, rate-limit, Turnstile, and no-store patterns. Enforce revocation and ownership checks server-side on every protected request. Avoid invasive device fingerprinting and secret leakage through logs, URLs, referrers, analytics, or browser history.

Keep the project within the existing Cloudflare Free architecture. Use D1 for durable coordination across Workers isolates; do not rely on in-memory pairing state. Expired challenge/session cleanup must be bounded and safe to repeat. Verify scheduled cleanup deployment separately rather than assuming it exists.

### 10.7 Implementation and release boundary

ChatGPT owns the major implementation and should follow the phase sequence and acceptance criteria in ACCOUNTLESS_CREATOR_SPACE.md. Routine engineering choices are delegated to ChatGPT when they preserve the approved invariants. Stop only for genuine product, security, data-integrity, Free-tier, or production-safety blockers.

Development implementation and verification do not authorize production deployment, production D1 migrations, Cloudflare provisioning, billing activation, or DNS changes. Those remain separately gated by explicit user approval.

### 10.8 Implemented baseline (additive migration `0002_creator_spaces.sql`)

- **Schema & triggers (`migrations/0002`–`0004`)**: `0002` adds Creator Space/device/session/recovery/pairing/ownership/import tables and additive `quizzes.revision`; `0003` adds pairing approval/completion/revocation integrity triggers; `0004` adds `sync_personal_history` (default 0) and a separate `creator_personal_attempts` table with a stable auto-increment sequence for bounded cursor pagination. No legacy tables are rewritten.
- **Sessions & recovery (`src/worker/crypto.ts`, `src/worker/creatorSpaceService.ts`, `functions/_middleware.ts`)**: `fc_space_session` cookie (`HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`, `Path=/api`, 30-day inactivity TTL, SHA-256 token hash in D1). Authenticated API activity rolls expiry forward at most once per five minutes; middleware refreshes the cookie only while the session, device and Space remain active. Device status/counts are derived from valid sessions. Recovery key format `FCS-<id:8>-<secret:28>` (~138.7 bits secret entropy, 100k-iteration PBKDF2 verifier, 5-failure/15-min lockout, generic `401` on invalid/rotated keys, rotation atomically invalidates prior key, recovery adds a new device without revoking existing active devices).
- **Pairing & QR (`src/components/QrCodeSvg.tsx`, `src/components/QrScanner.tsx`)**: offline QR generation plus user-initiated native `BarcodeDetector` camera scanning. `Permissions-Policy: camera=(self)` permits only same-origin camera access; no frames are uploaded. Manual entry remains the fallback. Scanning only fills the pairing payload; inspect and explicit approval remain mandatory. Payload format `fc-pair-v1:<code>:<pairingSecret>` contains no URL, session cookie, or recovery key.
- **Endpoints (`functions/api/creator-space/**`)**: the Creator Space API now includes personal-history GET/POST endpoints. Personal records are server-validated, deduplicated by Space/source attempt ID, limited to 25 writes per request, and read in 100-row sequence-cursor pages. They never enter official participant submission or leaderboard tables.
- **Concurrency & cleanup**: quiz metadata/question edits and Space preference edits check `expectedRevision` and return `409 REVISION_CONFLICT` with authoritative server state (`serverQuiz` / `serverState`). `src/worker/cleanup.ts` runs bounded deletes for `quizzes`, `rate_limits`, `device_pairings`, and `creator_device_sessions`.
- **Rollback / forward repair**: `0002_creator_spaces.sql` is strictly additive and leaves `0001_initial.sql` tables, legacy `FC-*` recovery codes, and `creator_sessions` intact. Because SQLite cannot trivially drop a `CHECK`-constrained column in place without table rebuilds, rollback in production should disable the new routes/UI via forward-fix rather than dropping tables; never execute `0002_creator_spaces.sql` against production D1 without a verified encrypted backup and explicit user approval.

### 10.9 Corrective implementation status (2027-01-01)

- **Pairing integrity (Phase 1):** implemented in migration `0003`; revocation expires outstanding approvals and active approver/Space checks guard approval and completion.
- **Session lifecycle (Phase 2):** rolling 30-day inactivity expiry, five-minute D1 write throttle, valid-session-derived status/counts, and revocation-safe cookie refresh are implemented.
- **Camera scanner (Phase 3):** native browser QR scanning, same-origin camera permission in both the Pages `_headers` file and Worker response headers, 5-scan/second detection cap, stream cleanup, explicit approval, and manual fallback are implemented. Real Android Chrome testing remains outstanding.
- **Personal history (Phase 4):** separate table/API, default-OFF opt-in, explicit local-history preview/import, batch writes, idempotency, stable sequence cursor pagination, and retry outbox are implemented. Existing personal data never affects official quiz results.
- **Saved display name (Phase 4):** server preference hydration and cross-device updates are implemented; generated guest names are not promoted to the shared preference.
- **Import integrity (Phase 5):** local preference imports use an atomic unique ledger plus revision-guarded update, consistent nickname validation, and stale/concurrent-write protection.
- **Legacy boundary:** separate legacy per-quiz credentials remain compatible and are not revoked by Creator Space device revocation. This is intentional pending a separate product decision.

### 10.10 Verification and production boundary

Backend Verification run [#53087208767](https://github.com/devdas74/FriendCheck/actions/runs/53087208767) passed on commit `952383e`, verifying Phase 1. The subsequent Phase 2–5 changes are on corrective source checkpoint `aed3491` and have not yet passed the workflow on that exact tree. The run on `952383e` must not be treated as verification of later code.

The exact current-head workflow, real Android Chrome scan, and final source/diff review remain pending. Migrations `0003` and `0004` are Development-only source until separately approved and applied to production. Do not deploy or migrate production as part of verification.

### 10.11 Help & Support (Development implementation)

- The footer opens a compact Help & Support page with basic FAQs and an anonymous report form. Reports require a category and a 10–3,000 character description; email is optional. No account, Creator Space ID, quiz ID, diagnostics, screenshot, or uploaded file is attached.
- Migration `0005_support_reports.sql` stores reports in a dedicated `support_reports` table within the same D1 database as quiz and Creator Space data. The public endpoint validates the payload, applies a D1-backed IP rate limit, and verifies Turnstile with the exact `support_report` action in enforced environments.
- The private inbox uses the separate Cloudflare Pages secret `SUPPORT_ADMIN_KEY` (minimum 32 characters). It is never bundled into frontend assets. The administrator enters it into the page; the browser keeps it in component memory only and sends it in an Authorization header. Server-side authorization compares SHA-256 digests without logging the key. Admin API requests are also rate-limited.
- The inbox lists the latest 100 reports and supports status updates and permanent deletion. It does not provide public tracking, email delivery, automatic replies, or diagnostics.
- Configure `SUPPORT_ADMIN_KEY` separately for each Cloudflare Pages environment before using the inbox. For local Pages development, put it only in ignored `.dev.vars`. Never put the key in `.env`, `VITE_*` variables, source, or Git.
- Reports are retained until the administrator deletes them. Optional email is stored with the report and is visible only in the protected inbox. This retention behaviour must be disclosed in the site's privacy notice.
- Migration `0005` is additive. It must be applied to preview/production only through their separately approved migration process; Development source verification uses local D1 only.

## 11. Current source and operational status (2027-01-01)

The current Development source includes revision invalidation for quiz delete/restore, revision-guarded dashboard toggles, Creator Space default-language wiring, support-reference consistency, and an expanded privacy notice. Regression tests were added to the existing D1 runtime and Playwright suites. Exact-head backend and UI workflows have not yet run for these changes.

The application has five migrations (`0001`–`0005`). Migration `0005` creates the `support_reports` table inside the existing D1 database, not a separate database. The current source privacy notice now describes this correctly.

The separate cleanup Worker config contains the production D1 database ID and a 15-minute schedule, but deployment and live scheduling remain unverified. Cloudflare Pages production branch `Development` is verified; current Development source deployment is not. The custom hostname is active but does not prove the latest code is live.

No production migration or deployment has occurred for Creator Space migrations `0002`–`0004` or support migration `0005`. The GitHub Artifact backup workflow has been removed; no replacement destination is approved. No production migration may proceed until an external backup path is agreed and verified.

### 10.12 Private administrator control centre — approved design

The private administrator area is a first-party FriendCheck route at `/admin`. It is broader than the support inbox; `/admin/reports` is one module within it. Current Development implementation details are recorded in section 10.13.

- **Single credential boundary:** `ADMIN_ACCESS_KEY` is the sole required site-wide administrator credential. The signed admin session authorizes the support module and explicitly allowlisted gated-feature testing. The old `SUPPORT_ADMIN_KEY` bearer path is optional legacy compatibility only and is pending removal; it is not required or intended for new configuration.
- **Admin-only testing:** The server may permit an authenticated administrator to exercise explicitly allowlisted feature paths while the corresponding public readiness gate remains closed. The exception is scoped to the administrator session/request; public feature flags remain unchanged.
- **Fail closed:** Missing, invalid, expired, or unverifiable admin authorization never grants bypass. Static HTML/UI access is not considered authorization; every protected API independently verifies the administrator session.
- **Preserved invariants:** Admin testing does not bypass Creator Space session ownership, per-Space isolation, consent, schema validation, CSRF/origin protections, rate limits, Turnstile where required, no-store handling, or audit-safe error handling.
- **No privilege escalation through testing:** The admin exception cannot bypass production migration/deployment guards, expose secret values, decrypt user Drive backups, impersonate users, or grant blanket access to private Creator Space content. Global public feature enablement and destructive data operations remain separately gated.
- **Initial role model:** One primary administrator. Delegated users/roles are deferred.
- **Planned modules:** Overview/health, support reports, gated-feature testing, and safe diagnostics. Additional modules require defined data and action boundaries before implementation.
- **Status:** Implemented on Development; exact-head verification remains pending. The user reports that `ADMIN_ACCESS_KEY` has been configured in Development, but this has not been independently inspected. No production setting has been changed.

### 10.13 Administrator control centre — Development implementation checkpoint

The first implementation is committed on Development. This section records the current source behaviour; it does not imply a production deployment or configured secret.

- **Entry and navigation:** `/admin` and `/admin/reports` render the private administrator area. There is no Admin tab in public navigation. The footer contains a visually hidden link that becomes visible on keyboard focus; authenticated administrators also see a normal footer link back to the control centre.
- **Credential:** Configure only `ADMIN_ACCESS_KEY` as the encrypted server-side site-administrator secret (minimum 32 characters; use a cryptographically random value). It is the single required credential for all administrator modules. Never put it in `VITE_*`, frontend source, URLs, browser storage, or Git. Local-only development may use ignored `.dev.vars`.
- **Session:** The server signs a stateless HMAC session using `ADMIN_ACCESS_KEY`. The browser receives only an `HttpOnly`, `Secure` on HTTPS, `SameSite=Strict` cookie scoped to `/api`, with an eight-hour expiry. Login requires same-origin validation and is limited to five attempts per IP per 15 minutes using the existing D1 rate-limit table. Rotating `ADMIN_ACCESS_KEY` invalidates all existing sessions. Logout clears the current browser cookie; because sessions are stateless, it does not revoke a copied token before expiry.
- **Readiness exception:** Pages middleware validates the signed session and allows only the explicitly allowlisted gated API paths: Creator Space API paths, the Google OAuth code exchange, and support-admin report paths. All other gated paths remain blocked. The allowlist is not a replacement for endpoint-level authorization.
- **Preserved controls:** Creator Space device/session ownership, per-Space isolation, validation, rate limits, Turnstile, origin checks, and schema requirements remain in force. The administrator exception does not enable global public feature flags, bypass production deployment/migration guards, or grant blanket access to private user data.
- **Support module:** Support report administration now lives in the private control centre and uses the site-admin session. An optional `SUPPORT_ADMIN_KEY` bearer-key fallback remains temporarily for legacy API clients; it is not needed by the current admin UI and is pending removal. The public Help & Support page no longer contains the administrator key form.
- **Feature testing:** An authenticated administrator receives Creator Space UI/API access while public visitors remain gated; Google Drive controls are exposed within the Creator Space backup area. The source-level feature flags remain unchanged.
- **Remaining:** The operational diagnostics/health module is not yet implemented; the overview currently reports public readiness-gate states. Delegated administrator accounts are out of scope. Exact-head test/build verification and interactive login testing remain pending. The user-reported Development secret configuration has not been independently verified.


## 12. Current accountless identity and synchronization direction (2027-01-02)

The current approved design supersedes historical recovery/Drive details in sections 8.1 and 10.3–10.5:

- Creator Space is the sole creator ownership boundary.
- QR pairing with explicit approval from an existing authorized device is the only way to add a device.
- There is no recovery key, per-quiz recovery code, Google identity recovery, or Google Drive backup. Losing every authorized device means losing access to the Space.
- Pairing automatically starts bidirectional synchronization. Scanner/responder roles confer no data priority.
- Missing owned records are added; newer valid revisions update older copies; append-only submissions merge by stable ID; tombstones prevent resurrection; conflicting concurrent edits are preserved and surfaced.
- Public and private Space-owned quizzes, question/answer-key data, official participant results, and shared preferences synchronize. Personal participant history remains opt-in/default-OFF.
- D1 remains authoritative for ownership, validation, accepted revisions, and synchronized server records. Device-local records are candidates, not authority, and require explicit ownership association.
- Google Drive OAuth, backup UI, encryption/recovery-code utilities, Drive synchronization, and Google-specific admin exceptions are to be removed after confirming no non-Drive callers.
- Full details and acceptance criteria: [ACCOUNTLESS_CREATOR_SPACE.md](ACCOUNTLESS_CREATOR_SPACE.md).
