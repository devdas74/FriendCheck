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

### P0 — Production schema compatibility

- **Status: Production inspected and migrations applied.** The explicitly approved production migration workflow [#53288747407](https://github.com/devdas74/FriendCheck/actions/runs/53288747407) succeeded on Development workflow-source SHA `8f337529538af7d6b122a8bcf1a737c6db4d08ea`. It applied migrations `0002`–`0009` to `friendcheck-prod`; the post-apply Wrangler check reported no migrations remaining.
- **Schema verification:** read-only workflow [#53293762756](https://github.com/devdas74/FriendCheck/actions/runs/53293762756) passed on source SHA `2024e9ee80355b3373283de2bc5075517dfb9d9c`; 75 expected and 75 observed application schema objects matched migrations `0001`–`0009`.
- The prior 0001-only schema compatibility blocker is resolved for the inspected production database.
- **Not implied:** schema migration/inspection is not a website deployment, current custom-domain verification, Google OAuth/Drive integration verification, or feature-gate approval.
- The user accepted using Cloudflare's existing recovery facilities for these migrations and rejected a separate production-wide D1 backup service and backup-dependent pre-migration gate. No external production D1 backup or remote restore drill is established. Preserve this limitation in any future production-operation decision.

### P0 — Exact-head Development verification and reversible launch gates

- **Status: GitHub verified.** Backend Verification #43 [run #53307760681](https://github.com/devdas74/FriendCheck/actions/runs/53307760681) and UI Verification #31 [run #53306513639](https://github.com/devdas74/FriendCheck/actions/runs/53306513639) both passed on exact Development SHA `929372b53ef100516074da4128c58f85f8596610`.
- Backend run: TypeScript, production frontend build, local D1 migrations, worker/security/integration tests, encrypted-backup format/recovery-target guard, local D1 export/isolated restore; test output reports 120 passed and 0 failed. Administrator session, allowlist and readiness-gate suites passed.
- UI run: production Pages build/output, local D1 migrations, desktop/mobile Chromium journeys, and visual audit passed.
- **Current disabled features:** Creator Space and its device/personal-history/restore flows; Google Drive OAuth/backup/synchronization; support report submission and support inbox. The gates remain in place intentionally.
- **Re-enable rule:** each feature stays gated until its own real external integration and user journeys are verified, operational/security prerequisites are satisfied, and the relevant backend/UI tests pass. Database migrations being present are necessary but not sufficient.
- No production website deployment or custom-domain verification is established by these two Development verification runs.

### P0 — Production deployment safety and launch preflight

- **Status: Implemented in Development; execution pending.** The manual deployment workflow checks out the exact dispatch SHA, rejects non-Development refs, and verifies the checked-out SHA. A separate `preflight-production` dispatch mode runs the read-only production checks without building or deploying.
- Production deployment now has a read-only preflight for the Cloudflare Pages production branch, D1 binding identity, Turnstile secret binding metadata, exact hostname allowlist, production enforcement variables, and custom-domain active/validation/verification state.
- The preflight must not print secret values. Google OAuth and administrator secrets are not required for this core-quiz launch gate while their associated optional features remain disabled.
- **Not verified yet:** the workflow has not been dispatched after this change; actual production Pages settings and secret metadata remain uninspected. Cloudflare API token must permit Pages Read/Metadata Read.
- **Safety:** no production deployment or manual workflow run is authorized by this implementation checkpoint. The read-only preflight itself still requires explicit approval to dispatch; production deployment requires separate explicit approval after source review and successful preflight.

### P1 — User-owned Google Drive backup and bidirectional sync

- **Status: Implemented; GitHub verified on current Development HEAD; real external integration pending.** The prior encrypted backup/restore and bidirectional sync implementation remains covered by Backend Verification #38 and UI Verification #26 on their exact SHAs. OAuth/Drive hardening is implemented on Development at `131c7c88d95f39d31051cc8b01a98a4300db7677`. Backend Verification #43 [run #53307760681](https://github.com/devdas74/FriendCheck/actions/runs/53307760681) passed on `929372b53ef100516074da4128c58f85f8596610`; its test command includes `tests/google-drive-upload.test.ts` and `tests/google-oauth.test.ts`, and the overall test output reports 120 passed, 0 failed. UI Verification #31 [run #53306513639](https://github.com/devdas74/FriendCheck/actions/runs/53306513639) also passed on that exact SHA. Real Google consent and Drive API operations remain pending.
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
- Production migrations 0002–0009 were applied by the explicitly approved workflow [#53288747407](https://github.com/devdas74/FriendCheck/actions/runs/53288747407); read-only schema verification [#53293762756](https://github.com/devdas74/FriendCheck/actions/runs/53293762756) later matched 75/75 expected application schema objects. This is separate from real Google Drive verification and does not establish a production website deployment.
- Initial backup creates the first Drive file only. Existing backups must be updated through reconciliation, not blind device-local replacement.
- Verify TypeScript/lint/build, local migrations through 0009, the focused OAuth and Drive upload tests, Backend Verification, and UI Verification on the exact final Development SHA. Then configure a local test OAuth client and complete the real Google Drive round trip. Production secrets and deployment remain separate approval gates.

### P1 — Private administrator control centre

**Approved direction:** Build a private administrator area inside FriendCheck. The support inbox is one module, not the entire administrator role.

Initial scope:

- Create a dedicated `/admin` control-centre entry with a clear overview and separate modules.
- Move support-report administration into `/admin/reports`, reusing the existing `support_reports` table and protected APIs. Keep public Help & Support as the submission surface.
- Add an administrator-only testing mode for explicitly permitted gated features (initially Creator Space and Google Drive). Public visitors must continue to see the existing readiness gates.
- Add a basic operational overview and diagnostics view using safe, non-sensitive operational signals. Do not expose secrets, raw session credentials, recovery keys, or private user content.
- Use `ADMIN_ACCESS_KEY` as the single required site-wide administrator credential and signed-session boundary for every admin module, including support reports. Remove the legacy `SUPPORT_ADMIN_KEY` bearer fallback after confirming all intended callers use the admin session.
- The initial model is one primary administrator. Delegated roles and additional testers are deferred.

Security and acceptance criteria:

- All administrator access and gate bypass decisions are verified server-side; hiding controls in the UI is not authorization.
- The admin testing exception is scoped to the authenticated admin session/request and never changes global public feature flags.
- Preserve Creator Space ownership/isolation, user consent, data validation, rate limits, Turnstile where applicable, CSRF/origin checks, and no-store protections.
- Admin access must not bypass schema/deployment guards, migration safety, production controls, or destructive-data safeguards.
- No blanket access to private Creator Space data, user impersonation, backup decryption, or unrestricted database mutation.
- Credentials must never appear in frontend bundles, URLs, persistent browser storage, logs, or analytics.
- Add regression tests proving unauthenticated users remain gated and authenticated administrators can reach only the explicitly permitted test paths.
- Implement and verify on Development only. Production secrets/configuration, migrations, and deployment require separate explicit approval.

**Implementation and verification progress — current Development HEAD `929372b53ef100516074da4128c58f85f8596610`:**

- Implemented the signed eight-hour `ADMIN_ACCESS_KEY` session, login rate limiting, hidden accessible footer entry, `/admin` control centre, `/admin/reports`, cookie-authenticated report operations, and the narrow Creator Space/Google OAuth/support-admin middleware allowlist.
- The public Help & Support page no longer contains the legacy administrator-key form. Report APIs accept the `ADMIN_ACCESS_KEY`-authenticated session; the optional legacy `SUPPORT_ADMIN_KEY` bearer fallback remains temporarily and is pending removal. The user chose `ADMIN_ACCESS_KEY` as the single required site-wide credential; do not configure or depend on the old key.
- Backend Verification #43 [run #53307760681](https://github.com/devdas74/FriendCheck/actions/runs/53307760681) passed on this exact HEAD. Its 120 passing tests include private administrator session validation, signature/tamper/expiry checks, allowlist boundaries, and readiness-gate middleware behaviour. UI Verification #31 [run #53306513639](https://github.com/devdas74/FriendCheck/actions/runs/53306513639) passed desktop/mobile journeys, but a dedicated interactive `/admin` login and report-management browser journey is not yet evidenced.
- Remaining: remove the legacy `SUPPORT_ADMIN_KEY` fallback after confirming all intended callers use the admin session; implement actual operational diagnostics; perform interactive admin login/session/report-management testing. The user reports that `ADMIN_ACCESS_KEY` is configured in Development, but this has not been independently inspected. Production secret configuration and deployment remain separate.

### P1 — Exact real-device camera journey

Verify QR scanning on real Android Chrome:

- Permission prompt occurs only after explicit user action.
- Rear-camera preference and scanning work.
- Scanning only inspects/fills a pairing request; it does not approve it.
- Camera tracks stop on close, completion, denial, and navigation.
- Unsupported/denied camera paths preserve manual-code fallback.
- Record device/browser details and observed results. Browser automation alone is not sufficient.

### P1 — Recovery and backup boundaries

- The user rejected a separate production-wide D1 backup system, GitHub Artifact storage, and a backup-dependent pre-migration gate. Do not reintroduce R2, server-side Drive upload, scheduled production backup workflows, or a new production backup gate without a changed user decision.
- Google Drive is user-owned only: each user stores their own encrypted data. It is not a production-wide D1 backup or recovery service for other users.
- No external production D1 backup or remote restore drill is established. Cloudflare Time Travel bookmark retrieval is not an external backup or proof of restore.
- Preserve this limitation in future production-operation decisions; never restore an old backup over live production as a test.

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

1. Complete the real Google OAuth consent and Google Drive API round trip on Development using a controlled test account and test Creator Space; keep public feature gates closed.
2. Test the interactive administrator login/session and support-report management journeys, then complete the non-sensitive operational diagnostics module.
3. Verify QR pairing with the real Android Chrome camera and manual fallback.
4. Continue broader launch-readiness checks for accessibility, abuse/moderation, privacy/retention, free-tier quotas, and production deployment/custom-domain evidence.

Production D1 migrations 0002–0009 have already been applied and the schema was read-only verified as recorded in [OPERATIONS.md](docs/OPERATIONS.md) and [VERIFICATION.md](docs/VERIFICATION.md). This does not authorize a website deployment or feature-gate removal. Any future production deployment, migration, export, restore, or configuration change still requires its own explicit approval.

## Historical implementation and verification notes (retained for audit)

### Backend Verification #36 follow-up — Development test correction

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

## Read-only production schema compatibility inspection — implementation added

- **Status:** Implemented on Development; manual runtime verification pending.
- Extend the existing read-only production D1 inspection workflow rather than adding duplicate workflow coverage.
- Reconstruct the expected schema from all numbered migrations in an in-memory SQLite database; compare production tables, columns, indexes, and triggers through a read-only Wrangler query.
- Fail closed on missing/unexpected objects, definition/column mismatches, or unparseable query output.
- **Commits:** script `fd20cdff25bcfe9d3e74dad7d75f064f1ce45dc9`; workflow `8402d9c597a7b6e964e7a115335902a73fd505a2`.
- **Next:** static review, then separate approval for manual dispatch. The implementation commit is not evidence of production schema compatibility.

### 2027-01-02 — First schema-verifier workflow attempt failed before comparison

- Existing read-only inspection workflow run [#53291066911](https://github.com/devdas74/FriendCheck/actions/runs/53291066911) was dispatched by the user on `Development` SHA `8776ebcdf530a91f534a1b4bb7a0cf55ea9d0dad`.
- Checkout, Bun setup, Cloudflare credential presence checks, and frozen dependency installation all passed. The schema-verifier step exited with status 1. The migration-list, D1 metadata, Time Travel bookmark, and final confirmation steps were skipped because the job failed.
- The job log shows the script raised `Remote read-only schema query failed (exit 1)`, but the script only emitted `remote.stderr`; it discarded `remote.stdout`. Both captured streams were not visible in the log, so the underlying Wrangler/SQL error cannot yet be established. This is a diagnostics gap in the verifier, not evidence that production schema mismatches.
- Failure-diagnostics correction committed on Development as `bf8198e8c2a37321be1b46632de7049c566b57b4`: on nonzero Wrangler exit, the script now prints captured stdout, stderr, exit status and signal (without printing environment secrets), and distinguishes failure to start Wrangler.
- No schema comparison result was produced. No production SQL writes, migrations, exports, restores, deployments, or Cloudflare configuration changes occurred.
- Next: inspect the corrected script and obtain a new explicit approval before manually rerunning the read-only inspection workflow; the rerun is needed to expose Wrangler's actual diagnostic output. Do not claim production schema compatibility until a complete run passes.

### Read-only production D1 schema verifier — correction in progress

- The verifier now avoids table-valued PRAGMA functions, filters sqlite_% , Cloudflare _cf_% , and d1_migrations objects (including indexes/triggers attached to them), and runs direct quoted PRAGMA table_info commands for application tables.
- Focused tests were added for internal-object filtering, identifier escaping, Wrangler JSON extraction, and direct PRAGMA construction.
- **Pending:** exact-head local test/type-check execution and a separate approved dispatch of the existing read-only inspection workflow. A source commit is not production schema verification.

### Follow-up — focused verifier tests added to existing workflow (2027-01-02)

- The existing read-only production inspection workflow now runs the focused schema-inspection regression tests before querying production. This adds no duplicate workflow.
- Auto Format #741 [run 53293176461](https://github.com/devdas74/FriendCheck/actions/runs/53293176461) passed; it is formatting-only. Focused tests and the live read-only inspection remain pending manual dispatch.
- Current Development source checkpoint at the time of this record: `8b20dcabae8f8297d11290bc5b55e0d6c141f74e`.

### 2027-01-02 — Corrected production D1 schema verification PASSED

- Manual read-only inspection workflow run [#53293762756](https://github.com/devdas74/FriendCheck/actions/runs/53293762756) completed successfully on Development commit `2024e9ee80355b3373283de2bc5075517dfb9d9c`.
- All 10 job steps succeeded. The seven focused schema-inspection regression tests passed (7 passed, 0 failed).
- Schema comparison: 75 expected application schema objects and 75 observed production application schema objects. Production tables, columns, indexes, and triggers matched the schema reconstructed from migrations `0001` through `0009` on the tested Development commit.
- Wrangler reported `No migrations to apply!` Production D1 metadata was retrieved for `friendcheck-prod` (database ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`, 22 tables, APAC, 413696 bytes). Time Travel bookmark retrieval also succeeded.
- The final workflow step confirmed no SQL writes, migrations, exports, restores, or deployments were run. This was a read-only verification; no production mutation or website deployment occurred.
- **Verified conclusion:** production D1 schema is compatible with the migrations on the tested Development commit. This does not itself authorize or perform deployment, Google OAuth setup, or Drive end-to-end testing.
