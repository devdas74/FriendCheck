# FriendCheck — Implementation Plan

**Last reconciled:** 2027-01-02  
**Working branch:** `Development`  
**Product authority:** [PRODUCT_SPEC.md](PRODUCT_SPEC.md)  
**AI operating rules:** [AI_INSTRUCTIONS.md](AI_INSTRUCTIONS.md)  
**Current snapshot:** [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md)  
**Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/ACCOUNTLESS_CREATOR_SPACE.md](docs/ACCOUNTLESS_CREATOR_SPACE.md)  
**Verification:** [docs/VERIFICATION.md](docs/VERIFICATION.md)  
**Production operations:** [docs/OPERATIONS.md](docs/OPERATIONS.md)  
**Decision history:** [docs/DECISION_LOG.md](docs/DECISION_LOG.md)  
**Monetization strategy:** [docs/MONETIZATION_PLAN.md](docs/MONETIZATION_PLAN.md)

## 1. Purpose and working model

FriendCheck is a mobile-first, accountless friendship-quiz product. The implementation must preserve the core creator and participant journeys, creator privacy, server-side scoring, safe recovery, and low-friction participation while remaining within the approved Cloudflare Free architecture.

The user is product owner. ChatGPT is the primary implementation and documentation agent on the existing `Development` branch. Do not create another working branch or modify Stable/default/backup branches under routine authority.

Before choosing a technical fix, follow the product-understanding and holistic-reasoning requirements in AI_INSTRUCTIONS.md. Solve the underlying user problem in the context of the whole product; do not patch a local symptom without considering the end-to-end journey and wider impact.

## 2. Implemented Development scope

The current Development source includes:

- Accountless quiz creation, publication, participation, scoring, result display, and creator recovery.
- Cloudflare Pages / Pages Functions / D1 (SQLite) architecture and Turnstile enforcement.
- SEO routes, sitemap, curated guides, and IndexNow integration.
- Accountless Creator Space with multi-device pairing, explicit approval, independently revocable device sessions, recovery key, legacy quiz claiming, server-authoritative synchronization, and cross-Space isolation.
- Opt-in personal-history synchronization (default OFF), explicit local-history import, and shared display-name/default-language preferences.
- Help & Support submission and protected support-report APIs.
- Quiz revision invalidation on delete/restore and revision-guarded dashboard state changes.
- Automated backend and browser verification suites.

Implementation status does not by itself establish production migration, deployment, or live-domain state. Use PROJECT_STATUS.md and OPERATIONS.md for those facts.

## 3. Current priority queue

### P0 — Review production-pending migrations and recovery prerequisites

- **Status:** Production migration state was freshly inspected read-only by workflow [#53243071160](https://github.com/devdas74/FriendCheck/actions/runs/53243071160) on Development workflow-source SHA `11bbb72e37c9f4b52a495f961500b2d1dc9ba8f7`.
- The workflow reported migrations `0002_creator_spaces.sql` through `0006_creator_space_backup_restore.sql` as pending in production; the earlier verified history records `0001_initial.sql` as applied.
- Next inspect the exact SQL and dependencies/order for migrations 0002–0006 on Development. Identify compatibility, data backfill, constraints, triggers, and forward-repair/rollback implications.
- Separately establish an external encrypted production backup destination and a tested isolated recovery procedure. A Time Travel bookmark is not a backup or restore test.
- Record any further evidence in OPERATIONS.md and VERIFICATION.md.
- **Do not apply migrations, export production data, restore, or deploy** as part of this review. Each production operation requires its own explicit approval.

### P1 — User-owned Google Drive backup and bidirectional sync

- **Status:** The prior encrypted backup/restore and bidirectional sync implementation remains covered by Backend Verification #38 and UI Verification #26 on their exact SHAs. OAuth/Drive hardening is implemented on Development at `131c7c88d95f39d31051cc8b01a98a4300db7677`: GIS authorization-code popup, same-origin Worker exchange, refresh-token discard, origin/CSRF/rate-limit checks, CSP/COOP, public privacy policy, local-development route, first-backup fix, and actual media read-back. Focused tests are included in Backend Verification but have not yet run on this exact SHA. Real Google consent and Drive operations remain pending.
- Use Google Drive API v3, the visible app-created backup folder, and the narrow drive.file scope. No full-Drive access.
- Encrypt in the browser with the independent backup recovery code using HKDF-SHA-256 and AES-256-GCM. Do not store OAuth refresh tokens or build a server-side Drive uploader.
- The browser checks production state when Creator Space opens. Full sync is explicit and requires Drive authorization plus the recovery code. Do not promise closed-browser background sync.
- Reconcile quizzes by per-record server revision and preferences by Space revision. Append official participant submissions and opted-in personal-history records by stable ID. Merge different records newer on each side. Stop on equal-revision/different-content or identity conflicts.
- Keep private/local quizzes, attempts and player name exclusively in browser storage and the user's encrypted Drive backup. Never submit private/local data to production.
- Include personal history only when the effective newer opt-in preference is ON. Turning it OFF stops future transfers but does not silently erase existing server-side rows.
- Retain minimal deletion tombstones so stale backups cannot resurrect deleted quizzes. Quiz content and participant rows still follow the existing 30-day recovery/purge policy.
- Support recovery into a newly created Creator Space when the original Space is lost. Preserve quiz/share identities when available; generate replacement identities on collisions. Restored quizzes remain private and closed.
- Use Google Drive File.version/appProperties plus a device-bound D1 sync lease. After upload, fetch the actual stored media and hash its bytes as well as checking metadata fingerprints; do not rely on metadata alone or modifiedTime alone.
- Use Google Identity Services authorization-code popup UX. The same-origin Worker validates Origin and X-Requested-With, exchanges the code with a server-only client secret, returns only a short-lived access token, and discards any refresh token. Tokens are never persisted.
- Publish the public privacy policy, link it from the app footer, and keep the static Pages and Worker CSP/COOP requirements synchronized.
- The local development server routes the OAuth exchange endpoint and reads local values from untracked .env.local. See [docs/GOOGLE_OAUTH_SETUP.md](docs/GOOGLE_OAUTH_SETUP.md) for exact configuration.
- Migrations 0007–0009 are source-only until separately approved and applied. No production D1 migration, restore, export, or deployment is part of this implementation.
- Initial backup creates the first Drive file only. Existing backups must be updated through reconciliation, not blind device-local replacement.
- Verify TypeScript/lint/build, local migrations through 0009, the focused OAuth and Drive upload tests, Backend Verification, and UI Verification on the exact final Development SHA. Then configure a local test OAuth client and complete the real Google Drive round trip. Production secrets and deployment remain separate approval gates.

### P1 — Dedicated support reports inbox

Approved direction: implement a dedicated in-product admin inbox at `/admin/reports`.

- Reuse the existing `support_reports` D1 table and protected `/api/support/admin/reports` APIs.
- Keep the public Help & Support page as the submission surface.
- Authenticate on the server using `SUPPORT_ADMIN_KEY`; never embed the key in frontend code, URLs, or browser storage.
- Support listing report reference/category/description/date/optional contact email, status transitions (New, Investigating, Resolved, Closed), and permanent report deletion.
- Use existing project UI patterns and accessibility conventions.
- Implement and verify on Development only. Production migration/deployment is a separate approval gate.

### P1 — Exact real-device camera journey

Verify QR scanning on real Android Chrome:

- Permission prompt occurs only after explicit user action.
- Rear-camera preference and scanning work.
- Scanning only inspects/fills a pairing request; it does not approve it.
- Camera tracks stop on close, completion, denial, and navigation.
- Unsupported/denied camera paths preserve manual-code fallback.
- Record device/browser details and observed results. Browser automation alone is not sufficient.

### P1 — Production backup and recovery readiness

- Agree an external user-controlled encrypted backup destination; GitHub Actions artifact storage is not acceptable for production backups.
- Verify an encrypted production export and restore into a separately provisioned recovery database only after explicit approval.
- Never restore an old backup over live production during a test.
- Update OPERATIONS.md with exact evidence. A Time Travel bookmark is not a backup or restore drill.

### P2 — Resolve Creator Space deletion and personal-history erasure

This is an open product/privacy decision, not an implementation task yet. The user must decide how deletion affects:

- owned quizzes and their official participant submissions;
- linked devices and sessions;
- legacy per-quiz recovery credentials;
- synchronized personal-history records and local copies;
- retention, backups, and irreversible purge timing.

Do not add destructive deletion or claim that turning sync OFF erases existing data before these semantics are approved.

### P2 — Broader launch-readiness review

- Confirm mobile and desktop user journeys.
- Complete accessibility review beyond automated contrast checks.
- Review abuse/reporting and moderation requirements.
- Confirm privacy disclosures match actual data flows and retention.
- Reassess free-tier quotas and operating limits using current provider documentation before production rollout.

## 4. Verification policy

- Run focused local tests first, then relevant regression suites.
- Use the existing Backend Verification and UI Verification workflows; do not create duplicates.
- Manual GitHub Actions workflows require explicit user approval because Actions minutes are limited.
- Record exact run URL/ID, branch, tested SHA, checks, result, warnings, and limitations in docs/VERIFICATION.md.
- A run only verifies the SHA and scope shown by its logs.
- Do not run Development migrations against production.
- No production deployment, migration, resource provisioning, billing, DNS/nameserver change, or backup/restore operation without explicit approval.

## 5. Completion and handover

A work item is complete only when its acceptance criteria pass and the result is documented. Every meaningful checkpoint must record the branch and full SHA, decisions, files changed, exact tests/results, workflow evidence, unresolved risks, and next action.

At handover, report:

1. user problem and product outcome;
2. changed files and commit SHA;
3. design choice and important trade-offs;
4. exact verification evidence;
5. what remains unverified or blocked;
6. documentation updated;
7. next checkpoint.

Detailed Creator Space invariants and test scenarios remain in docs/ACCOUNTLESS_CREATOR_SPACE.md. Do not duplicate that entire specification here.

## Completed implementation — approved Google Drive backup on Development

- **Status:** Implemented on Development; Backend Verification #33 passed all eight checks, including local D1 export and isolated restore.
- The browser encryption, versioned backup envelope, strict snapshot validation, authenticated resumable restore API, visible Drive integration, and backup/restore UX are present in source.
- The workflow imports tables/indexes, then data, then reinstalls unchanged application triggers; foreign-key integrity and trigger presence are asserted.
- Production/remote D1 restore, Google Cloud OAuth configuration, and a real Drive API round trip remain unverified.

## 4. UI verification follow-up — completed

- **Status:** GitHub verified on Development by UI Verification #23 [run #53242126285](https://github.com/devdas74/FriendCheck/actions/runs/53242126285), exact tested SHA `c61b50aaf800dc63590abf5d36e98b8b82787574`.
- `public/_headers` is aligned with the Google origins already allowed by `src/worker/http.ts`.
- `scripts/verify-pages-output.ts` validates the required Google script, API, and frame origins in their correct CSP directives.
- The workflow passed production Pages build/output, local D1 migrations, Chromium desktop/mobile journeys, and visual-audit screenshot/Playwright report upload.
- No production deployment, production migration, or live-domain verification was performed.

## 5. Next operational checkpoint

- Review migration SQL/dependencies for production-pending migrations 0002–0006.
- Assess the external encrypted backup and isolated recovery path required before any production migration.
- Do not apply migrations, export production data, restore, or deploy without separate explicit approval.

## Backend Verification #36 follow-up — Development test correction

- **Finding:** one runtime restore test attempted to import personal history even though the backup's effective `syncPersonalHistory` preference was OFF. The server correctly returned 409; this is an approved privacy guard, not an application defect.
- **Implemented:** positive restore fixture now enables the opt-in; a separate regression test asserts that opt-out restore is rejected. Commit: `4ca1d7e9db1695b6594d6c64811755130401aa0e`.
- **Status:** Implemented; exact-head test and Backend Verification are pending. Do not weaken the server-side opt-in guard.

## Backend Verification #37 — completed successfully

- **Status:** Backend Verification passed on Development SHA `7e848f136bbb3f25b6550d1aa5034977db0dea5e`, run [#53257103199](https://github.com/devdas74/FriendCheck/actions/runs/53257103199).
- TypeScript, production build/Pages output, local migrations, Workers/Creator Space/SEO/IndexNow tests, security/D1 integration, encrypted backup guards, and local D1 export/isolated restore all passed.
- The corrected personal-history restore fixture and opt-out rejection regression test are included. Main Workers/Creator Space suite reported 96 passing tests.
- Scope remains Development/local test infrastructure; production migration/deployment, real Google Drive OAuth/Drive API round trip, and physical Android verification remain separate gates.

### P1 — Google Drive sync source-audit correction

- **Implemented on Development:** normal Sync with Drive now enforces that the encrypted backup's `sourceSpaceId` matches the authenticated active Creator Space before applying local data or writing production state.
- A different/missing source Space ID is rejected. Use the separate Restore backup flow for cross-Space recovery; it retains explicit preflight/confirmation.
- Regression tests cover same-Space acceptance and different/missing ID rejection.
- **Verified:** Backend Verification #38 and UI Verification #26 passed as recorded above. **Pending:** real Google OAuth/Drive round-trip testing. Manual GitHub workflow dispatch still requires explicit user approval.

- Auto Format #634 passed. Backend Verification #38 and UI Verification #26 subsequently passed; see [docs/VERIFICATION.md](docs/VERIFICATION.md).

### Next action — real Google OAuth and Drive integration verification

- First inspect the existing OAuth implementation, redirect/callback handling, token lifetime/storage, requested scopes, and Drive API calls. Derive the exact Google Cloud test-project and Web OAuth client configuration from the source; do not guess at redirect URIs or origins.
- Then test with a dedicated Google account and non-production test Creator Space: authorization, first encrypted file creation, download/decrypt, version-checked update, ciphertext read-back, bidirectional sync, interruption/retry, conflict handling, and restore into a separate test Space.
- Confirm private/local data is excluded from production API requests and D1.
- This is a test-account integration exercise. It does not authorize production deployment, production migrations, production data operations, billing, DNS changes, or Stable/default-branch edits.
