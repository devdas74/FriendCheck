# FriendCheck Verification Guide

Verification and deployment workflows are **manual (`workflow_dispatch`)**. Only the explicitly named deployment operation can deploy; production deployment has independent branch, schema, and confirmation gates.

## Local Verification Commands

```bash
bun install --frozen-lockfile # Deterministic install using committed bun.lock (Bun 1.4.5)
npm run lint                  # Type-check client (tsconfig.json) and Worker (tsconfig.worker.json)
npm run build                 # Build dist/ and run scripts/verify-pages-output.ts
npm run db:migrate:local      # Apply all pending migrations from migrations/ to local D1 (friendcheck-local)
node --import tsx --test tests/worker-unit.test.ts tests/seo.test.ts tests/indexnow.test.ts tests/d1-runtime.test.ts tests/cleanup.test.ts tests/backup.test.ts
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
npm run db:export:local
npx wrangler d1 execute friendcheck-local --local --persist-to /tmp/friendcheck-d1-restore-state --file .wrangler/backup-local.sql
npx wrangler d1 execute friendcheck-local --local --persist-to /tmp/friendcheck-d1-restore-state --command "PRAGMA foreign_key_check; SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

The backend workflow creates a synthetic probe row, exports through the package script, restores into a separate local D1 state, and asserts that the probe row survived. This does not touch remote D1.

## Encrypted Production Backup (manual; not yet production-verified)

Set `FRIENDCHECK_BACKUP_PASSPHRASE` interactively (at least 20 characters; use a unique randomly generated passphrase and store it separately from the backup), then run:

```bash
npm run db:backup:prod
npm run db:restore:recovery -- friendcheck-prod-YYYYMMDDTHHMMSSZ.sql.enc friendcheck-recovery-drill
```

The first command exports production D1 into a private temporary directory, encrypts it with AES-256-GCM, writes only the encrypted file with owner-only permissions, and removes the plaintext temporary directory. The second command decrypts into a private temporary directory and imports into an already-created separate remote D1 database. It rejects production, preview and local targets. Never restore an old dump over live production: it may resurrect records deleted after the backup.

Manual policy: create at least weekly and before migrations/releases; retain each encrypted backup no longer than seven days; keep it in user-controlled encrypted storage, never GitHub. D1 Time Travel's seven-day retention is separate and cannot be controlled by this policy. Production export and remote restore have not been run; both require explicit approval and provisioned production/recovery D1 resources.

## GitHub Actions Workflows

- `.github/workflows/backend-verification.yml` — Manual trigger. Uses `oven-sh/setup-bun@v2` (`bun-version: "1.4.5"`) + `bun install --frozen-lockfile` and Node 22. Runs lint, build + Pages output verification, local D1 migrations, `tests/worker-unit.test.ts`, `tests/seo.test.ts`, `tests/indexnow.test.ts`, **`tests/d1-runtime.test.ts`** (isolated in-memory SQLite D1 harness, synthetic data only), live `wrangler pages dev` (bound to `SITE_ORIGIN=https://friendcheck.devdas74.com`) + `tests/security.test.ts`, and local D1 SQL export/restore verification, encrypted-backup format tests, and scheduled-cleanup unit tests. No production D1 binding or credentials are available to this job.
- `.github/workflows/ui-verification.yml` — Manual trigger. Installs dependencies via `bun install --frozen-lockfile`, runs Playwright desktop & mobile Chromium journeys against `wrangler pages dev` + local D1, and uploads visual audit screenshots.
- `.github/workflows/indexnow-submission.yml` — Manual trigger. Installs dependencies via `bun install --frozen-lockfile` and submits live sitemap URLs to IndexNow for the configured `site_origin` (defaults to `https://friendcheck.devdas74.com`).
- The former `.github/workflows/backup-production-d1.yml` workflow was removed because its only persistent destination was GitHub Artifact storage, which the user rejected. The encrypted `scripts/d1-backup.ts` CLI utility remains available for an explicitly chosen user-controlled backup path. No replacement storage destination is approved and no production backup has been taken. Before any production migration, agree on and verify an external backup destination accessible to the user.\n- `.github/workflows/migrate-production-d1.yml` — Separate manual-only production schema migration gate. Requires `confirm_migrate == "MIGRATE_AFTER_BACKUP"`, which is an explicit assertion that a current encrypted production backup has been created and verified outside GitHub. It checks Cloudflare credentials only in remote-access steps, installs the frozen Bun lockfile, lists remote production migration state before and after, and applies pending migrations through `npm run db:migrate:prod` against `[env.production]`. This workflow has **not** been run; no production schema migration is claimed. Do not treat the confirmation string as proof that a backup exists.
- `.github/workflows/deploy-production.yml` — Manual, explicit Pages environment gate on `Development`. Choose `operation=validate` (default) for checks only; `deploy-preview` deploys the fixed `preview` branch and requires `confirm_deploy=DEPLOY_PREVIEW`; `deploy-production` deploys the fixed `Development` branch and requires `confirm_deploy=DEPLOY_PRODUCTION_AFTER_MIGRATIONS`. Before either deployment, the workflow reads the Cloudflare Pages project configuration and verifies that the chosen branch maps to the intended Preview or Production environment. Production deployment is blocked unless Cloudflare's configured `production_branch` is exactly `Development`. Production deploy verifies that every committed SQL migration is recorded in the remote D1 `d1_migrations` table and blocks if any are missing; run the separate migration workflow successfully first, after creating and verifying an encrypted backup outside GitHub. Cloudflare API secrets are used only for deploy operations. The public repository variable `VITE_TURNSTILE_SITE_KEY` must be non-empty. `TURNSTILE_SECRET_KEY` and `SUPPORT_ADMIN_KEY` remain Cloudflare Pages server-side secrets. The workflow does not apply migrations automatically.
- Preview Pages deployments use branch `preview` and exact Turnstile hostname allowlist `preview.friendcheck.pages.dev`; deployment is blocked while the preview D1 database ID remains a placeholder. Production uses branch `Development` and the production hostname allowlist in `wrangler.toml`. Neither migration nor deployment has been run against production as part of this workflow correction.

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
14. Turnstile fails closed (`503`) without secret or valid non-wildcard `ALLOWED_TURNSTILE_HOSTNAMES` in every enforced environment (`preview`, `production`, `TURNSTILE_REQUIRED=true`, or secret set), enforces raw exact `data.action === expectedAction` (rejecting whitespace-padded values with `403`), enforces exact hostname allowlisting (`403` on missing/unexpected hostnames), and never trusts client-side widget state alone.
15. Verification files (`/google41c4af822451fe97.html` and `/b0030138-e340-4767-8b5f-b266f9884207.txt`) remain byte-for-byte intact.

## Independent audit follow-up (2026-12-31)

All six correction items from `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md` section 15 have been addressed in source and verified locally:

1. `src/worker/turnstile.ts` enforces exact non-empty `action === expectedAction` and exact non-empty `hostname` (with production `ALLOWED_TURNSTILE_HOSTNAMES` mandatory); covered by regression tests in `tests/worker-unit.test.ts`.
2. Active origin defaults use `https://friendcheck.devdas74.com` (production/fallback) and `http://localhost:5173` (local dev). Retired `friendcheck.ai.studio` removed from active source, static SEO assets, workflows, and tests; `scripts/verify-pages-output.ts` guards built SEO assets against regressions.
3. `.github/workflows/deploy-production.yml` validates non-empty `VITE_TURNSTILE_SITE_KEY` (public GitHub Actions variable) before build. `TURNSTILE_SECRET_KEY` remains exclusively a Cloudflare server-side secret.
4. `.github/workflows/backend-verification.yml` runs `tests/d1-runtime.test.ts` against an isolated in-memory SQLite D1 harness using synthetic data only (no production D1 binding or credentials).
5. All workflows use **Bun (`1.4.5`) + `bun install --frozen-lockfile`** against the committed `bun.lock` (`lockfileVersion: 2`).
6. Obsolete `firebase-applet-config.json` removed; `metadata.json` retained and documented as active AI Studio workspace metadata. Search Console and IndexNow verification files remain untouched.

**Historical verification status:** the original AI Studio workspace could not push directly and the manual workflows had not yet been run at that point. Subsequent GitHub commits and workflow results are recorded below. Production deployment remains separate and requires explicit approval.

## Follow-up audit correction (2026-12-31)

All three follow-up findings from `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md` section 16 have been addressed locally in this workspace:

- **16.1 Bun lockfile (`bun.lock`, Bun `1.4.5`, `lockfileVersion: 2`):** ChatGPT committed a correction on `Development` (`092f883eab600d1eab939d16ccf2554a548db0ad`) aligning the root workspace `dependencies` and `devDependencies` exactly with `package.json`; retired direct Express/PostgreSQL/Drizzle/`cookie-parser`/`dotenv` entries were removed from the root workspace and `tsx` moved under `devDependencies`. The committed file was fetched again and the root declarations were compared against `package.json`. **The Bun-generated lockfile refresh and `bun install --frozen-lockfile` have not yet been executed in this environment** (Bun is unavailable here; GitHub Actions were intentionally not triggered to preserve the user's limited minutes). The existing `packages` resolution section has not been regenerated/pruned; frozen-install acceptance remains pending.
- **16.2 Preview Turnstile hostname policy (`wrangler.toml`, `src/worker/turnstile.ts`):** `[env.preview.vars]` sets `ALLOWED_TURNSTILE_HOSTNAMES = "development.friendcheck.pages.dev"` (exact match only; no wildcards). `verifyTurnstileToken` now fails closed with `503` whenever `ALLOWED_TURNSTILE_HOSTNAMES` is missing or contains `*` in any enforced environment (`preview`, `production`, `TURNSTILE_REQUIRED=true`, or `TURNSTILE_SECRET_KEY` set). Covered by regression tests in `tests/worker-unit.test.ts`.
- **16.3 Exact raw Turnstile action matching (`src/worker/turnstile.ts`):** compares `typeof data.action === "string" && data.action === expectedAction` directly without trimming or normalization. Whitespace-padded (`" create_quiz "`, `" create_quiz"`, `"create_quiz "`), empty, missing, wrong-case, and mismatched actions fail closed with `403`. Covered by regression tests in `tests/worker-unit.test.ts`.

At the time of this follow-up audit, manual GitHub Actions workflows had not yet been triggered. The later backend and UI verification results are recorded below. No production deployment, Cloudflare provisioning, billing, DNS or nameserver changes were made.

## Verified GitHub run (2026-12-31)

Backend Verification run [#52967875359](https://github.com/devdas74/FriendCheck/actions/runs/52967875359) completed successfully on Development commit `596ca0990bd1d91eabaec77318211102572d0c55`.

All workflow steps passed, including frozen Bun install, TypeScript validation, production build, local D1 migrations, Worker/SEO/IndexNow/D1 runtime tests, security and D1 integration tests, and SQL backup export plus restore into a separate local D1 persistence state. The workflow's export command intentionally omits `--persist-to` because Wrangler's `d1 export` command does not support that flag; the subsequent `d1 execute` restore commands use `--persist-to` to isolate the restored database.

This is a local synthetic-data backup/restore drill only. It does not constitute a production backup, Cloudflare provisioning, or deployment verification.

## UI contrast test stabilization (2026-12-31)

Following UI Verification run [#52968196133](https://github.com/devdas74/FriendCheck/actions/runs/52968196133), the Copy Challenge light-theme contrast assertion failed once at 4.4346:1 and passed on retry. Source review found the tested stable light and dark button color pairs have ample contrast; the assertion switched color schemes and sampled computed styles immediately while the controls used `transition-colors`.

The Development branch now contains a focused test-only correction:

- `playwright.config.ts`: set Playwright `reducedMotion: "reduce"`, matching the application's existing reduced-motion CSS behavior and removing color-transition timing from visual assertions.
- `tests/ui/friendcheck.spec.ts`: wait for active element animations/transitions to finish before sampling colors. Failure output now includes computed foreground, background and measured ratio.
- The WCAG AA threshold remains unchanged at **4.5:1**.
- No production palette or application UI code was changed.

Implementation commits: `a8dcf255344a2859073457bff83774d0719e9994`, `70f1314017a91f60cd9ac680949ec2dc71b8ea9a`, and `f988269e28733bbf17beb07de3fa7ea3a87b4c06`. The last commit corrected the color-channel parsing regex; the final source was fetched and compared against the original tested revision. The comparison contains only the two intended test files.

**Verification result:** UI Verification run [#52969389423](https://github.com/devdas74/FriendCheck/actions/runs/52969389423) completed successfully on Development commit `aef59177c534136bc29051ec4a58cfe55244e7e4`. The workflow completed on its first attempt; Playwright reported **2 passed** (desktop Chromium and Pixel 7 mobile Chromium) in 21.4 seconds, with no retry. The contrast assertions for WhatsApp Share and Copy Challenge in both themes were part of the passing journey, so all four sampled pairs met the unchanged 4.5:1 threshold. Frozen Bun install, Chromium setup, Pages production build, local D1 migrations and visual audit artifact upload also passed. The tested commit is still the current Development head at the time of this documentation update.

This verifies the corrected test setup and the exercised local UI journey. It does not replace a full manual accessibility audit or verify production deployment. No production deployment, Cloudflare provisioning, billing, DNS or nameserver changes were made.

## Backup and scheduled cleanup correction (2026-12-31; implementation pending workflow verification)

Development changes add:

- Supported local export command without the invalid `--persist-to` export flag.
- AES-256-GCM encrypted manual production export/decryption utility using a scrypt-derived key, random salt/nonce, authenticated payload, owner-only encrypted output file, and private temporary plaintext cleanup.
- Restore target allowlist restricted to `friendcheck-recovery-<label>`; no production overwrite path.
- Backend workflow synthetic probe export/restore into separate local D1 persistence and row-preservation assertion.
- Scheduled Worker configuration and handler for bounded quiz/rate-limit cleanup every 15 minutes; manual deployment only, production D1 ID remains a placeholder. Pages middleware cleanup remains a traffic-driven fallback.
- Documented weekly/pre-release backup cadence, seven-day manual backup retention, and distinction from D1 Time Travel retention and 30-day in-product restore.

This is a source implementation only until the user manually triggers Backend Verification. No production export, remote restore, D1 provisioning, Worker deployment, billing, DNS or nameserver changes have been performed.

## Encrypted backup and scheduled cleanup — successful backend verification (2026-12-31)

User-triggered Backend Verification run [#52971462661](https://github.com/devdas74/FriendCheck/actions/runs/52971462661) completed successfully on Development commit `7dc6c83a39dd9ddd634a0907ddcbe37ff7b91a52` (run attempt 1).

The job log confirms:

- Bun 1.4.5 frozen install, client/Worker TypeScript validation, production frontend build and Pages output verification passed.
- Local D1 migration passed.
- Worker/SEO/IndexNow/D1 runtime and cleanup tests: **28 passed, 0 failed**.
- Security/D1 integration tests: **12 passed, 0 failed**.
- Encrypted backup tests: **3 passed, 0 failed**, including authenticated round-trip and malformed/empty/weak-input rejection.
- The workflow exported local D1 through `npm run db:export:local`, restored it into a separate local persistence directory, and verified the synthetic row `synthetic-backup-check` survived. The restore output showed the expected schema tables and no reported foreign-key violations.

This verifies the automated local tests and local synthetic-data export/restore path on the exact Development commit. It does **not** verify a production D1 export, remote recovery-database restore, production D1 provisioning, or scheduled Worker deployment. The cleanup Cron Worker remains a source/config implementation only until its database ID is configured and deployment is explicitly approved.

Non-blocking log warnings: Vite reports the main JavaScript chunk exceeds 500 kB minified; Node emits a `punycode` deprecation warning; GitHub warns that actions/checkout@v4 and setup-node@v4 currently target Node 20 and are being forced to Node 24. These did not fail the run and are separate maintenance/performance follow-ups.

Repository branch-list check after the run returned `Development` and two backup branches; no branch named `Stable` was present in the API result. Do not infer a Stable branch was protected or untouched from this check; clarify the intended stable branch name before any merge/release operation.

No production deployment, remote D1 operation, cleanup Worker deployment, Cloudflare provisioning, billing, DNS or nameserver changes were made.

## 10. Accountless Creator Space — implementation report and verification status

The approved Accountless Creator Space and multi-device access implementation (`migrations/0002_creator_spaces.sql`, `src/worker/creatorSpaceService.ts`, 17 `/api/creator-space/*` Pages Functions, updated quiz authorization/optimistic concurrency, offline client-side QR pairing, and `CreatorSpaceView`) has been verified locally in this workspace:

- **TypeScript validation**: `npm run lint` (`tsc --noEmit && tsc -p tsconfig.worker.json --noEmit`) passed with exit code `0`.
- **Production build & Pages output scan**: `npm run build` (`vite build && node --import tsx scripts/verify-pages-output.ts`) passed, including `_routes.json`, `_headers`, verification files, SEO assets, and the forbidden-client-strings scan (`verifier_hash`, `key_lookup_hash`, `secret_hash`, `creator_space_recovery`, `creator_device_sessions`).
- **Automated unit & isolated D1 runtime suite**: `node --import tsx --test tests/worker-unit.test.ts tests/seo.test.ts tests/indexnow.test.ts tests/d1-runtime.test.ts tests/cleanup.test.ts tests/backup.test.ts tests/creator-space-unit.test.ts tests/creator-space-runtime.test.ts` passed **39/39 tests, 0 failures** (covers `0001_initial.sql` + `0002_creator_spaces.sql`, dual independent device sessions, QR/manual pairing approval/expiry/rejection/race/idempotent-replay, recovery key rotation/lockout without silent revoke, cross-Space IDOR denial, `409 REVISION_CONFLICT`, `QUIZ_LOCKED` trigger preservation, explicit single-quiz legacy claims, legacy `FC-*` compatibility, idempotent local import rejecting `participant_attempt`, and bounded cleanup of expired pairings/sessions).
- **Live browser verification (`playwright-cli` on `http://127.0.0.1:3000`)**:
  - Verified desktop (`1440×900`) and mobile (`390×844`) views for Discover, unauthenticated Creator Space onboarding, live client-side QR + manual confirmation code generation, and authenticated Creator Space sections (`Quizzes`, `Devices`, `Link Device`, `Claim Legacy`, `Import Local`, `Recovery & Settings`).
  - Verified and fixed two mobile layout defects: clipped `"Leaderboard"` nav link on `390px` (compact mobile nav labels `Quizzes` / `Space` / `Leaders`) and wrapped Creator Space tab bar (balanced `3×2` mobile grid with `Settings` label on `< sm`). Re-verified zero horizontal overflow (`scrollWidth: 390, innerWidth: 390, overflow: false`) and zero app console errors.
  - Note on local Turnstile: when a production `VITE_TURNSTILE_SITE_KEY` is present in the environment, Cloudflare Turnstile widget rejects `127.0.0.1` with code `110200` on local HTTP dev (expected domain restriction; production/preview Turnstile enforcement remains unchanged and fail-closed).

**Repository sync correction (2027-01-01):** the implementation described above was subsequently pushed to GitHub `Development`. The current head is `0e21b5007e1e8414884c6461839bbd54fec0f0a5`; the implementation commit is `677725f1aacbea20edbf2c700b0e88d659124ee9`, followed by the formatting commit. The earlier statement that it had not been pushed is historical and no longer describes repository state.

**Verification boundary:** the 39/39 test, TypeScript, build, and Playwright results above are recorded as implementation-workspace results. They have not yet been independently reproduced against the pushed tree, and no GitHub Actions run has been confirmed for `0e21b50`. Do not present those local results as independently verified CI.

**Production boundary:** no production D1 migration for `0002_creator_spaces.sql`, Creator Space production rollout, or scheduled cleanup Worker deployment has been performed or approved. Cloudflare provisioning, billing, DNS, and nameserver changes remain outside this Development implementation.

## 11. Creator Space corrective phases — implementation and verification state (2027-01-01)

The original source audit was against Development `0e21b50`. The corrective implementation is now present through Phase 5 on the current Development head. The workflow evidence below is deliberately tied to the exact commit it tested.

### Phase 1 verified

Backend Verification run [#53087208767](https://github.com/devdas74/FriendCheck/actions/runs/53087208767) completed successfully on commit [`952383e`](https://github.com/devdas74/FriendCheck/commit/952383ea95223089586ec2306786c1acb0af800e).

The job passed frozen Bun install, TypeScript validation, production build/Pages output checks, local D1 migrations, runtime/security integration, and synthetic backup/export/restore verification. The reported test groups were 40 runtime/unit tests, 12 security/integration tests, and 3 backup tests: 55 total, zero failures. The run used isolated synthetic local D1 data and did not access production D1.

### Phases 2–5 implemented, awaiting exact-head verification

Corrective source checkpoint: [`4f760e2`](https://github.com/devdas74/FriendCheck/commit/4f760e29baf9a41824fb0eef7b2b264ec6a8a7e3); subsequent commits in this checkpoint are documentation-only. The source changes after `952383e` include:

1. **Session lifecycle:** rolling 30-day inactivity expiry, five-minute D1 write throttling, accurate active/expired/revoked status and active-session counts, middleware cookie refresh only after server-side active-session validation, and regression tests for expiry/revocation.
2. **Camera QR scanner:** same-origin, user-initiated native `BarcodeDetector` scanning, rear-camera preference, bounded scan rate, track cleanup, scan-to-inspect only, and manual fallback. A real Android Chrome camera test remains outstanding.
3. **Personal attempt history:** additive migration `0004_creator_space_personal_history.sql`; default-OFF Space-wide opt-in; separate table/API; server-side validation; idempotent batches; stable auto-increment cursor pagination (100 rows/page); 25-record write batches; local retry outbox; explicit preview/import of existing local history; and tests for isolation, opt-in, validation, deduplication and cursor paging.
4. **Saved display name:** server preference hydration and synchronization across linked devices; generated guest names are not promoted to the shared preference.
5. **Local import integrity:** atomic unique-ledger/revision-guarded preference updates, consistent nickname validation, and concurrent duplicate-import regression tests.

**Do not claim these phases passed CI yet.** Run #53087208767 tested `952383e`, before the above changes. The existing manual Backend Verification workflow must be run against the exact exact corrective source checkpoint after the user approves verification.

### Remaining acceptance gates

- Exact-head Backend Verification: frozen install, TypeScript, production build, migrations through `0004`, all unit/runtime/security tests, and synthetic backup/restore.
- Real Android Chrome test: camera permission, rear-camera selection, scan-to-inspect, explicit approval, stop-stream cleanup, permission-denied path, unsupported-browser/manual fallback.
- Cross-device browser verification: display-name hydration/update, opt-in OFF behavior, explicit import, outbox retry, cursor continuation, revocation, and cross-Space isolation.
- Legacy compatibility: verify Creator Space revocation does not silently mutate independent legacy per-quiz credentials.
- Confirm frozen dependency install on the exact final head and confirm `bun.lock` remains unchanged.
- Production migration/deployment for `0003` and `0004` remains separately approval-gated. No production D1 access or deployment is part of the Development verification workflow.

Backend Verification run [#53090875667](https://github.com/devdas74/FriendCheck/actions/runs/53090875667) failed in the personal-history cursor test because its expected batch count remained 50 after the implementation limit was reduced to 25. The API result was 25; the stale assertion was corrected in commit `4f760e2`. Rerun Backend Verification on the current Development head before treating Phases 2–5 as verified.

No duplicate workflow was created. No production D1 migration, deployment, Cloudflare provisioning, billing, DNS or nameserver changes were made.

## 12. Help & Support implementation (2027-01-01)

Development source adds the Help & Support page, anonymous report submission, migration `0005_support_reports.sql`, and a separately authenticated support inbox. The report form collects only category, description, and optional email. It does not attach diagnostics, quiz data, Creator Space identity, IP address, or screenshots. D1 rate-limit records continue to use the Cloudflare edge IP under the existing abuse-protection policy.

The public endpoint uses strict Zod validation, same-origin checks, D1-backed rate limiting, and Turnstile action `support_report`. The administrator endpoints require `SUPPORT_ADMIN_KEY` (minimum 32 characters), use constant-time digest comparison, and have a separate D1-backed rate limit. The key is entered at runtime and held in component memory only.

**Verification state:** source and regression tests have been added, but no local command or GitHub Actions workflow has yet been run against this change. Do not mark the feature verified until frozen dependency install, TypeScript, build/Pages output checks, migrations through `0005`, and all automated tests pass on the exact Development commit. Real Cloudflare Turnstile and protected inbox access also require configuring the server-side secret in the target environment. No production migration or deployment is included.

## 13. Exact-head correction checkpoint — verification required (2027-01-01)

Development source correction commits currently culminate in `96c6349338b7139e91d70bcf0be759daa430ce57` before this documentation-only update. Changes since the previous Creator Space/Help & Support verification evidence:

- `src/worker/quizService.ts`: soft deletion and recovery restoration both increment `quizzes.revision`.
- `src/App.tsx`: dashboard Public/Private and Open/Closed toggles include the quiz's `expectedRevision` and refresh instead of sending an unversioned update if revision metadata is missing.
- `tests/d1-runtime.test.ts`: the deleted/restored quiz lifecycle asserts two revision increments, rejects a stale editor's attempt to set the restored quiz public with `409 REVISION_CONFLICT`, and verifies it remains private and closed.
- `src/components/CreateQuizView.tsx` and `src/App.tsx`: Creator Space's saved `locale` preference is passed into new quiz payloads.
- `tests/ui/friendcheck.spec.ts`: a new Playwright journey creates a Creator Space, selects Hindi, and asserts that a new quiz POST carries `locale: "hi"`.
- `src/components/SupportView.tsx`: admin inbox reference formatting now matches the 12-character reference returned to the submitter.
- `tests/d1-runtime.test.ts`: asserts the submitted support reference matches the ID-derived admin reference.
- `src/App.tsx`: privacy disclosure now distinguishes legacy and Creator Space sessions, describes Creator Space/device/recovery data, opt-in personal-history synchronization and its non-erasure semantics, private-link leaderboard visibility, and the support table's actual D1 location.

Auto Format run [#53106618805](https://github.com/devdas74/FriendCheck/actions/runs/53106618805) succeeded on source commit `96c6349`. An earlier Auto Format run for commit `bf9574f` failed to push its formatting commit because additional Development commits had advanced the branch while that run was executing; the later latest-head formatter run succeeded. This is a formatting-workflow race, not a test result.

The assistant attempted a local checkout to execute tests, but the execution environment could not resolve `github.com`; therefore no local TypeScript, build, backend test, or Playwright command was run in this pass. **Backend Verification and UI Verification must be manually triggered on the exact final Development head after this documentation update.** No production D1 access, migration, deployment, backup export, Cloudflare provisioning, billing, DNS or nameserver changes were made.

The GitHub Artifact backup workflow has been removed. Production migration remains blocked until an external backup path is agreed and verified.


The UI Verification workflow no longer uploads screenshots or the Playwright HTML report as GitHub Actions artifacts. Test output remains in the job log; local screenshots/reports exist only on the ephemeral runner and are discarded after the job. The production backup artifact workflow has been removed. There are no active `actions/upload-artifact` steps in the current workflow tree.