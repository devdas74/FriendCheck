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

FriendCheck is a mobile-first, accountless friendship-quiz product. The implementation must preserve the accountless creator and participant journeys, privacy, server-side scoring, QR-only device continuity, symmetric bidirectional synchronization, and low-friction participation while remaining within the approved Cloudflare Free architecture.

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

## 3. Current priority queue — approved QR-only redesign (2027-01-02)

The user superseded the earlier recovery-key and Google Drive architecture. The current authoritative product rules are in [PRODUCT_SPEC.md](PRODUCT_SPEC.md), [DECISION_LOG.md](docs/DECISION_LOG.md), and [ACCOUNTLESS_CREATOR_SPACE.md](docs/ACCOUNTLESS_CREATOR_SPACE.md).

### P0 — Creator ownership consolidation and legacy transition

- **Approved addition (2027-01-02):** First quiz creation without a Space session must show the no-recovery warning, create the first Creator Space only after explicit confirmation, then continue into quiz creation. Reject new quiz creation without a valid Space session. This must be implemented in the same cutover that removes both recovery-code systems; do not temporarily create ownerless quizzes or silently expose a recovery key.

- Make Creator Space session the only creator authorization boundary.
- Create new quizzes directly under the authenticated Space.
- Remove new per-quiz recovery-code issuance and legacy recovery authentication.
- Remove Creator Space recovery-key generation, rotation, and recovery endpoint.
- Migrate only quizzes whose ownership can be proven through an already-valid authenticated session and explicit creator confirmation.
- Do not auto-claim shared-browser records. Preserve unclaimable legacy quizzes without guessing ownership; disclose that code-only management access will end.
- Restore deleted quizzes only through the owning Space's active device session within the existing retention window.

### P0 — QR pairing as the only device-addition path

- Retain short-lived, one-time QR challenges, explicit existing-device approval, independent device sessions, server-side expiry/replay checks, and revocation.
- Remove manual short-code login fallback. A visual confirmation value may remain only as a QR mismatch check.
- No all-devices-lost recovery path exists.
- Verify both pairing directions, approver revocation, replay, expiry, concurrency and device revocation.

### P0 — Pairing-triggered symmetric bidirectional synchronization

- Pairing now refreshes the server-owned Space quiz inventory on both the approving device and the newly paired device. The app also refreshes the inventory when a linked device returns online or becomes visible. This is the first server-state synchronization step; it does not yet merge legacy browser-local quiz objects.
- Missing public/private quizzes and related owned records are added to the side that lacks them.
- Higher valid revisions update lower revisions, regardless of which device initiated pairing.
- Merge append-only participant submissions by stable ID.
- Propagate tombstones; never resurrect deleted quizzes from stale devices.
- Merge non-overlapping changes only when deterministic; preserve and surface same-record conflicts.
- Retain D1 server authority for ownership, validation and accepted revisions; local browser data is never auto-owned.
- Make synchronization paginated, leased, idempotent, resumable and integrity-verified. Show pairing authorized separately from sync complete.
- Keep personal participant history opt-in/default-OFF.

### P0 — Retire Google Drive completely

- Remove Google OAuth, Drive APIs, backup/restore UI, backup recovery code, encryption/decryption flow, Drive sync coordinator, Google configuration variables and Google-only admin exceptions.
- Remove backup-only staging schema with a new forward-only D1 migration after dependency audit.
- Preserve generic revision, tombstone, append-only participant, conflict, restore and validation logic still used by normal Creator Space flows.
- Do not rewrite already-applied migration files.

### P1 — Administrator session restoration

- Validate the signed admin session on initial application load regardless of route.
- Restore admin-only access after server confirmation; do not persist client-only admin state.
- Revoke access on logout/expiry/401; preserve backend allowlist and public feature gates.
- Keep administrator access separate from Creator Space ownership and user data.

### P1 — Quiz-specific monetization design

- No monthly subscription and no user-managed licence keys.
- Design server-side purchase orders and entitlements attached to quiz IDs.
- Save drafts before checkout; verify payment server-side; record purchases idempotently; automatically publish after confirmation.
- Keep uncertain payments pending and reconcile without duplicate payment requests.
- Provider selection, accepting terms, billing, paid services and checkout integration remain outside current implementation until a separate cost/provider proposal is approved.

### P1 — Documentation, exact-SHA verification and release readiness

- Update product, AI instructions, architecture, operations, monetization and verification records.
- Run focused tests first. Reuse existing Backend Verification and UI Verification workflows only after source review and separate user approval for the Actions budget.
- No production migration/deployment or Stable/default branch change is included.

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
