# FriendCheck — Production Operations and Recovery Record

**Scope:** Production infrastructure facts and evidence only. This document must distinguish an observed fact from an assumption. Update it after every approved production action or meaningful read-only inspection.

## 1. Infrastructure direction

- Hosting: Cloudflare Pages.
- Backend: Pages Functions / Workers runtime.
- Database: Cloudflare D1 (SQLite).
- Bot protection: Cloudflare Turnstile Free.
- Intended custom hostname: `friendcheck.devdas74.com`.
- Existing DNS provider/nameservers are to remain unchanged; only the FriendCheck record may be considered after explicit approval.
- No billing activation or paid Cloudflare services under the approved plan.

Do not place account tokens, secret values, recovery keys, or production data in this document.

## 2. Production D1 identity

A successful read-only inspection run reported:

- Database name: `friendcheck-prod`
- Database ID: `a932aab5-df1b-4455-8a8f-b59cac5665f2`
- Region: APAC
- Table count reported by inspection: 8

This is the database identity observed by the inspection run, not a guarantee that its schema or migration state has not changed since.

## Current verified production state — 2027-01-02

- **Migrations applied:** production D1 migrations `0002`–`0009` were applied by the explicitly approved manual workflow [#53288747407](https://github.com/devdas74/FriendCheck/actions/runs/53288747407), using Development workflow-source SHA `8f337529538af7d6b122a8bcf1a737c6db4d08ea`. The pre-apply listing showed all eight pending; the post-apply listing reported `No migrations to apply!`.
- **Independent schema verification:** read-only workflow [#53293762756](https://github.com/devdas74/FriendCheck/actions/runs/53293762756), on Development source SHA `2024e9ee80355b3373283de2bc5075517dfb9d9c`, matched 75 expected and 75 observed application schema objects reconstructed from migrations `0001`–`0009`.
- **Scope:** this verifies the inspected production D1 schema against that migration set. It does not prove that the current Development website commit is deployed, that the custom domain serves it, or that optional Creator Space/Drive/support features are ready.
- **Recovery limitation:** no external production D1 backup or remote restore drill is established. The user-approved migration approach used Cloudflare's existing recovery facilities; a Time Travel bookmark is not an external backup or proof of restore.
- **Website deployment:** the last positively verified manual production deployment remains the older commit recorded in section 4 below. Current Development HEAD and custom-domain content have not been verified as deployed by this record.
- **Production Pages configuration:** Turnstile secret presence, hostname allowlist, production D1 binding, custom-domain active status, and other live settings remain unverified until the hardened read-only preflight is actually run. No secret values belong in this document or workflow logs.

## 3. Verified production migration history

### Migration run #52997144624

- Run: https://github.com/devdas74/FriendCheck/actions/runs/52997144624
- Source commit: `5d3ab08377a9c1d40ab36121e0c0f4f1e07a04e5`
- The run successfully listed remote migrations before and after applying migrations.
- Both lists showed `0001_initial.sql` only.
- The source tree at that commit contained only `migrations/0001_initial.sql`.
- **Verified conclusion:** migration `0001_initial.sql` was successfully applied by this run.
- **Not established:** whether any later manual or automated migration action changed production after this run.

Historical snapshot note: the following read-only inspections recorded migrations `0002`–`0009` as pending at their respective run times. Those observations were superseded by the successful migration run and independent schema verification recorded in the **Current verified production state** section above. Retain the entries below as audit history; do not read them as the present migration state.

### Current-state inspection — run #53243071160

- Workflow: [Inspect Production D1 Recovery Support (Read Only)](https://github.com/devdas74/FriendCheck/actions/runs/53243071160)
- Workflow definition: [inspect-production-d1-recovery.yml](https://github.com/devdas74/FriendCheck/blob/Development/.github/workflows/inspect-production-d1-recovery.yml)
- Date: 2027-01-02
- Branch / exact source SHA: `Development` / `11bbb72e37c9f4b52a495f961500b2d1dc9ba8f7`
- Trigger: manual `workflow_dispatch`
- Result: **success**; all nine workflow steps completed.
- Read-only migration query: `bunx wrangler d1 migrations list friendcheck-prod --remote --env production`.
- Output listed these as **Migrations to be applied**:
  - `0002_creator_spaces.sql`
  - `0003_creator_space_pairing_integrity.sql`
  - `0004_creator_space_personal_history.sql`
  - `0005_support_reports.sql`
  - `0006_creator_space_backup_restore.sql`
- D1 metadata: database `friendcheck-prod`, ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`, region APAC, 8 tables, size 151,552 bytes; read replication disabled.
- Time Travel bookmark retrieved: `00000025-00000000-00005154-b909bbc02db634cc1e9634c1f664ebdd`.
- Final workflow confirmation: no SQL, migrations, exports, restores, or deployments were run.

**Verified conclusion:** the inspected production database has migration `0001_initial.sql` recorded as applied from the earlier verified history, while migrations `0002` through `0006` were listed as pending by this fresh inspection. This is a production migration gap, not authorization to apply the migrations.

**Recovery limitation:** bookmark retrieval confirms that the Time Travel metadata query works. It is not an external backup and does not prove that a restore is possible or tested. No production export or remote recovery drill has been performed.

### Historical current-state inspection — run #53284374525 (superseded by the applied-migration evidence above)

- Workflow: [Inspect Production D1 Recovery Support (Read Only)](https://github.com/devdas74/FriendCheck/actions/runs/53284374525)
- Branch / exact source SHA: `Development` / `1c748b70d6adc67368acfa1ceb82bbccc42df05f`
- Trigger: user-approved manual `workflow_dispatch`; result: **success**.
- Production database: `friendcheck-prod`, ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`, APAC; 8 tables; 151,552 bytes.
- Applied migration list: `0001_initial.sql`.
- Pending migrations: `0002_creator_spaces.sql`, `0003_creator_space_pairing_integrity.sql`, `0004_creator_space_personal_history.sql`, `0005_support_reports.sql`, `0006_creator_space_backup_restore.sql`, `0007_creator_space_sync_tombstones.sql`, `0008_creator_space_sync_leases.sql`, and `0009_creator_space_sync_tombstone_on_recreate.sql`.
- Time Travel bookmark retrieval succeeded. This is metadata only, not an external backup or tested restore.
- The workflow is read-only. No SQL, migrations, exports, restores, or deployments were run.

**Current compatibility finding:** migration 0002 adds `quizzes.revision`, and migration 0006 adds `quizzes.restore_pending` and `quizzes.restore_id`. The current `src/worker/quizService.ts` uses revision fields in normal quiz reads/updates and filters on `restore_pending = 0` in normal quiz queries. Therefore, hiding Creator Space and support reporting does **not** make the current application compatible with the production schema at migration 0001. The current full-site build must not be deployed against that schema or bypass the migration guard.

## 4. Verified production deployment history

### Deployment run #52997479254

- Run: https://github.com/devdas74/FriendCheck/actions/runs/52997479254
- Source commit: `5d3ab08377a9c1d40ab36121e0c0f4f1e07a04e5`
- Logs confirm production build, TypeScript checks, Pages output verification, Wrangler upload, and Cloudflare deployment completion.
- Deployment URL: https://3e6367ef.friendcheck-8bi.pages.dev
- **Verified conclusion:** this run deployed the artifact built from the stated source commit.
- **Not established:** that current Development HEAD is deployed, or that the intended custom hostname serves this artifact.

A later run #53099514974 successfully configured the Pages production branch as `Development`. Changing the production branch setting is not itself proof that a deployment occurred. Run #53099638549 was validation, not another deployment.

Do not claim that no other automatic deployment happened unless deployment mode/history has been independently established. The last manually triggered deployment positively verified in the inspected history is the run above.

## 5. Backup and recovery

### Encrypted backup implementation

`scripts/d1-backup.ts` implements encrypted SQL export/restore support:

- AES-256-GCM authenticated encryption.
- scrypt-derived encryption key.
- Random salt and nonce.
- Passphrase requirement of at least 20 characters.
- Encrypted export file with restrictive local permissions.
- Temporary plaintext cleanup.
- Restore target restricted to a separately named `friendcheck-recovery-<label>` D1 database; production, preview, and local targets are rejected by the restore guard.

The script does not upload to Google Drive or another external storage destination.

### What has and has not been verified

- Synthetic local export/encryption/restore tests passed in Backend Verification.
- No verified external production D1 backup exists in the evidence reviewed.
- No remote production recovery drill has been performed.
- A Time Travel bookmark was retrieved successfully by the read-only inspection workflow. Bookmark retrieval is not a restore and does not prove a recovery drill.
- The user rejected GitHub Artifact storage for production backups. Do not use it as a production backup destination.
- Google Drive was discussed as a possible destination, but no connected/approved automated upload path is established here.

**Decision reconciliation (2027-01-02):** The user explicitly rejected implementing a separate production-wide D1 backup system and a backup-dependent pre-migration gate. Do not reintroduce R2 storage, server-side Drive upload, scheduled backups, or a new backup gate. No verified external production backup or remote recovery drill exists. This leaves a deliberate recovery-risk trade-off to resolve with the user before any production migration; do not silently waive it or treat a Time Travel bookmark as a backup.

## 6. Cleanup Worker

A separate scheduled cleanup Worker is defined in `wrangler.cleanup.toml`. It performs bounded cleanup of expired quizzes and rate-limit records on a 15-minute schedule. Its production deployment is not verified. It must not be described as running in production without fresh deployment evidence.

## 7. Production safety rules

- Development migrations must never be run against production as part of testing.
- Production migration and deployment are separate actions and require explicit user approval.
- Before a migration: inspect current applied migrations, review the exact SQL and ordering, document rollback/forward-repair limitations, and obtain explicit user approval for the production data-risk/recovery approach. The user rejected a separate production-wide backup system and backup-dependent pre-migration gate; do not silently reintroduce either or silently assume the risk is accepted.
- Never restore an old backup over live production without an explicit recovery decision and a reviewed risk of resurrecting records deleted after the backup.
- Verification workflows must not deploy or mutate production.
- Do not enable billing, paid services, or change DNS/nameservers under routine implementation authority.
- Never place secret values, tokens, recovery keys, or production exports in GitHub source, logs, or artifacts.

## 8. Append-only event ledger

Add new dated entries here after each production operation or inspection. Include action type (read-only / mutation / deployment / migration / backup / restore), actor/approval, workflow URL, source SHA, exact target, result, and limitations. Correct errors with a dated correction entry; do not erase prior events.
\n\n### 2027-01-02 — Read-only production D1 inspection #53243071160\n\n- **Action:** read-only production inspection; user approved the workflow run.\n- **Run:** https://github.com/devdas74/FriendCheck/actions/runs/53243071160\n- **Branch / source SHA:** `Development` / `11bbb72e37c9f4b52a495f961500b2d1dc9ba8f7`.\n- **Result:** success; all nine steps passed. The workflow checked Cloudflare credentials without exposing values, listed remote applied migrations, retrieved D1 metadata, retrieved the Time Travel bookmark, and confirmed it made no changes.\n- **Migration result:** `0002_creator_spaces.sql`, `0003_creator_space_pairing_integrity.sql`, `0004_creator_space_personal_history.sql`, `0005_support_reports.sql`, and `0006_creator_space_backup_restore.sql` were listed as pending.\n- **Database observation:** `friendcheck-prod`, ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`, APAC, 8 tables, 151,552 bytes, read replication disabled.\n- **Time Travel bookmark:** `00000025-00000000-00005154-b909bbc02db634cc1e9634c1f664ebdd`.\n- **No mutation:** no SQL, migrations, exports, restores, or deployments were run.\n- **Limitations:** this is a migration-state and metadata inspection only. It does not verify an external backup, a production restore, or the safety of applying the pending migrations.\n- **Next:** review the exact SQL and dependency/order implications of migrations 0002–0006, then separately assess production backup and isolated recovery readiness. No migration or deployment is authorized by this inspection.\n

## 2027-01-02 — Production backup architecture decision

- The user explicitly decided **not** to implement a separate production-wide D1 backup system.
- Do not add R2 backup storage, server-side Google Drive uploaders, OAuth refresh-token storage, scheduled production backup workflows, pre-migration backup gates, or backup-dependent recovery drills unless the user changes this decision.
- The approved Google Drive feature is user-owned only: each user stores their own encrypted snapshot. It is not a production database backup, does not protect other users' data, and must not be described as one.
- The user's browser is only a client that downloads/decrypts their own Drive file and submits their own permitted Creator Space records through the normal authenticated production API. It never acts as a server or source of service for other users.
- This decision does not change the existing evidence: production D1 migrations 0002–0006 were listed as pending in the 2027-01-02 read-only inspection, and no production migration, export, restore, or deployment was performed.
- On 2027-01-02, the user explicitly approved proceeding with the pending production migrations using Cloudflare's existing recovery facilities, without creating a separate external production database backup. This accepts the documented limitation that no external backup or tested remote restore exists; the Time Travel bookmark is not represented as a backup.

### 2027-01-02 — Read-only production D1 inspection #53284374525

- **Action:** read-only production inspection; user explicitly approved the inspection workflow.
- **Run:** https://github.com/devdas74/FriendCheck/actions/runs/53284374525
- **Branch / source SHA:** `Development` / `1c748b70d6adc67368acfa1ceb82bbccc42df05f`.
- **Result:** successful inspection. Production database metadata and migration state were retrieved; no production mutation occurred.
- **Database observation:** `friendcheck-prod`, ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`, APAC, 8 tables, 151,552 bytes.
- **Migration state:** only `0001_initial.sql` recorded as applied; migrations `0002`–`0009` all pending.
- **Compatibility implication:** current quiz code depends on `quizzes.revision` (0002) and `restore_pending` / `restore_id` (0006), including in normal quiz queries. Current full-site source is therefore not compatible with the observed production schema, even when optional feature UIs are gated.
- **No mutation:** no SQL, migration, export, restore, or deployment was run.
- **Next:** keep the migration guard. Resolve the production schema/recovery approach and separately approve any migration and deployment. The user's decision not to build a separate production-wide backup system remains in force.

### 2027-01-02 — Production migration approach approved; workflow gate updated

- **Action:** Development-only workflow and documentation update; no production mutation.
- **User approval:** user approved applying pending production D1 migrations using Cloudflare's existing recovery facilities, without a separate external production database backup.
- **Workflow:** `.github/workflows/migrate-production-d1.yml` now requires the exact acknowledgement `MIGRATE_WITH_CLOUDFLARE_RECOVERY`; it still lists remote migration state before and after applying migrations and serializes migration runs.
- **Development commit:** `56c98e0b221fd8326a0457b2e3c37129c88509a6` updated the gate; `9fc2cf72b714021261c1dfb7d645bd1182ad3210` corrected its confirmation/error wording.
- **Migration status:** not yet run. Last verified production state remains `0001_initial.sql` applied and `0002`–`0009` pending, based on read-only run #53284374525.
- **Recovery limitation accepted:** no external production D1 backup or tested remote restore is available. Cloudflare Time Travel metadata retrieval is not an external backup or proof of a successful restore.
- **Deployment:** not approved by this migration approval and not performed.

### 2027-01-02 — Production migration workflow repaired

- **Action:** Development-only YAML correction and GitHub registration verification; no production operation.
- **Starting Development HEAD:** `24a7933940d86c6ee6ba23212d4209f4d57a21a9`.
- **Root cause:** the `confirm_migrate` input description used single quotes around text containing the unescaped apostrophe in `Cloudflare's`. This made the YAML invalid. GitHub's workflow API consequently reported the filename as the workflow name; earlier run [#53287858038](https://github.com/devdas74/FriendCheck/actions/runs/53287858038) was a failed push-event run with zero jobs.
- **Correction:** changed the description to a double-quoted YAML scalar. The earlier quoted top-level `on` key was not the root-cause fix.
- **Commit:** `13ce83be4ee746be39a249a918629bc3c23ab7fb`.
- **GitHub verification:** workflow API now returns declared name `Apply Production D1 Migrations (Manual Gate)`, state `active`, updated at `2027-01-02T16:35:14+05:30`. This verifies workflow parsing/registration. Manual dispatch and execution remain untested and were not performed.
- **Production state:** no migration, SQL, export, restore, database write, or deployment occurred. Last production migration observation remains read-only run [#53284374525](https://github.com/devdas74/FriendCheck/actions/runs/53284374525): 0001 applied, 0002–0009 pending.

### 2027-01-02 — Read-only production schema verifier added (not yet run)

- **Approval:** user approved implementation of a schema verifier by extending the existing read-only inspection workflow. This approval did not authorize workflow dispatch or any production mutation.
- **Starting Development HEAD:** `8f337529538af7d6b122a8bcf1a737c6db4d08ea`.
- **Implementation commits:** verifier script `fd20cdff25bcfe9d3e74dad7d75f064f1ce45dc9`; workflow integration `8402d9c597a7b6e964e7a115335902a73fd505a2`.
- **Behaviour:** reconstructs expected application schema from all numbered Development migrations in in-memory SQLite; performs one remote read-only Wrangler query of `sqlite_master` and `pragma_table_info`; compares tables, columns, indexes, triggers and their definitions; exits non-zero on mismatch or unparseable output.
- **Production safety:** query is SELECT-only. The existing workflow's migration-list, D1 metadata, and Time Travel bookmark steps remain read-only. No SQL mutation, migration, export, restore, deployment, or Cloudflare configuration change was performed by this implementation.
- **Current limitation:** the latest prior production inspection retrieved metadata and reported 22 tables, but did not inspect table/column/index/trigger definitions. The new verifier has not yet been dispatched, so production schema compatibility remains unverified at this checkpoint.
- **Next:** complete source review, then obtain separate approval before manually dispatching the existing read-only inspection workflow. Do not treat implementation or commit as production verification.

### 2027-01-02 — First schema-verifier workflow attempt failed before comparison

- Existing read-only inspection workflow run [#53291066911](https://github.com/devdas74/FriendCheck/actions/runs/53291066911) was dispatched by the user on `Development` SHA `8776ebcdf530a91f534a1b4bb7a0cf55ea9d0dad`.
- Checkout, Bun setup, Cloudflare credential presence checks, and frozen dependency installation all passed. The schema-verifier step exited with status 1. The migration-list, D1 metadata, Time Travel bookmark, and final confirmation steps were skipped because the job failed.
- The job log shows the script raised `Remote read-only schema query failed (exit 1)`, but the script only emitted `remote.stderr`; it discarded `remote.stdout`. Both captured streams were not visible in the log, so the underlying Wrangler/SQL error cannot yet be established. This is a diagnostics gap in the verifier, not evidence that production schema mismatches.
- Failure-diagnostics correction committed on Development as `bf8198e8c2a37321be1b46632de7049c566b57b4`: on nonzero Wrangler exit, the script now prints captured stdout, stderr, exit status and signal (without printing environment secrets), and distinguishes failure to start Wrangler.
- No schema comparison result was produced. No production SQL writes, migrations, exports, restores, deployments, or Cloudflare configuration changes occurred.
- Next: inspect the corrected script and obtain a new explicit approval before manually rerunning the read-only inspection workflow; the rerun is needed to expose Wrangler's actual diagnostic output. Do not claim production schema compatibility until a complete run passes.

### 2027-01-02 — D1 schema inspection query correction (Development-only)

- The earlier verifier's single query used the table-valued pragma_table_info(...) function and could include Cloudflare-reserved _cf_ internal objects. Both are potential causes of D1 SQLITE_AUTH / error 7500; the generic error did not prove which one failed first.
- The verifier now retrieves the object inventory using a plain sqlite_master SELECT, excludes SQLite internals, _cf_ objects, and d1_migrations (including child indexes/triggers), then uses direct PRAGMA table_info("...") for each application table with correctly escaped identifiers.
- This changes only read-only schema inspection code. No production query was run as part of the source correction; no SQL write, migration, export, restore, deployment, or configuration change occurred.
- Focused regression tests cover filtering, identifier quoting, Wrangler JSON row extraction, and the direct PRAGMA statement. Runtime test evidence and fresh production schema inspection remain pending.

### Follow-up — focused verification wired into the existing inspection workflow (2027-01-02)

- Added the focused regression-test command `node --import tsx --test tests/d1-schema-inspection.test.ts` immediately before the remote schema comparison in the existing read-only inspection workflow. No duplicate workflow was created.
- The tests cover case-insensitive reserved-name filtering, indexes/triggers attached to internal objects, application-object retention, identifier escaping, Wrangler JSON result extraction, and direct PRAGMA generation.
- Auto Format #741 [run 53293176461](https://github.com/devdas74/FriendCheck/actions/runs/53293176461) passed after formatting the updated workflow. This is formatting verification only; it did not execute the focused tests or query production.
- **Current Development HEAD:** `8b20dcabae8f8297d11290bc5b55e0d6c141f74e`.
- **Pending:** focused tests and the existing read-only production inspection still need an actual manual dispatch. No production schema result is claimed.

### 2027-01-02 — Corrected production D1 schema verification PASSED

- Manual read-only inspection workflow run [#53293762756](https://github.com/devdas74/FriendCheck/actions/runs/53293762756) completed successfully on Development commit `2024e9ee80355b3373283de2bc5075517dfb9d9c`.
- All 10 job steps succeeded. The seven focused schema-inspection regression tests passed (7 passed, 0 failed).
- Schema comparison: 75 expected application schema objects and 75 observed production application schema objects. Production tables, columns, indexes, and triggers matched the schema reconstructed from migrations `0001` through `0009` on the tested Development commit.
- Wrangler reported `No migrations to apply!` Production D1 metadata was retrieved for `friendcheck-prod` (database ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`, 22 tables, APAC, 413696 bytes). Time Travel bookmark retrieval also succeeded.
- The final workflow step confirmed no SQL writes, migrations, exports, restores, or deployments were run. This was a read-only verification; no production mutation or website deployment occurred.
- **Verified conclusion:** production D1 schema is compatible with the migrations on the tested Development commit. This does not itself authorize or perform deployment, Google OAuth setup, or Drive end-to-end testing.

## Administrator access secret — Development/Preview setup

- The private control centre requires a Cloudflare Pages encrypted server-side secret named `ADMIN_ACCESS_KEY` with at least 32 characters. Use a cryptographically random value (prefer 32 random bytes or stronger), stored in a password manager.
- `ADMIN_ACCESS_KEY` is the single required site-wide administrator credential, including support-report administration. Do not configure or depend on a separate `SUPPORT_ADMIN_KEY`; the optional legacy bearer fallback remains a cleanup item until all intended callers are confirmed migrated. Do not add the key to GitHub repository variables, `VITE_*`, frontend code, URLs, browser storage, logs, or committed `.env` files.
- For local-only development, place it in the ignored `.dev.vars` file. For Cloudflare testing, configure it only in the chosen non-production Pages environment first. Production configuration requires separate explicit approval.
- The value is also the HMAC signing key for eight-hour administrator sessions. Rotating it invalidates every existing session. Logging out clears the current browser's cookie but does not revoke a copied stateless token before expiry.
- **Current state at the administrator implementation checkpoint:** no `ADMIN_ACCESS_KEY` secret was configured by this work; no production settings were changed.

### 2027-01-02 — Production D1 migrations 0002–0009 applied

- **Action:** production D1 migration; explicitly approved by the user for this specific operation using Cloudflare's existing recovery facilities. The user had rejected a separate production-wide backup system and backup-dependent pre-migration gate.
- **Run:** [Apply Production D1 Migrations #53288747407](https://github.com/devdas74/FriendCheck/actions/runs/53288747407).
- **Branch / workflow-source SHA:** `Development` / `8f337529538af7d6b122a8bcf1a737c6db4d08ea`.
- **Result:** workflow completed successfully. Its pre-apply listing showed migrations `0002_creator_spaces.sql` through `0009_creator_space_sync_tombstone_on_recreate.sql` (eight migrations) pending. Wrangler executed against remote database `friendcheck-prod` (ID `a932aab5-df1b-4455-8a8f-b59cac5665f2`); the post-apply migration-list step reported `No migrations to apply!`.
- **Independent follow-up:** read-only schema verifier [#53293762756](https://github.com/devdas74/FriendCheck/actions/runs/53293762756), source SHA `2024e9ee80355b3373283de2bc5075517dfb9d9c`, matched 75 expected and 75 observed application schema objects for migrations `0001`–`0009`.
- **Recovery limitation:** no external production D1 backup or remote restore drill is established. The accepted approach used Cloudflare's existing recovery facilities; a Time Travel bookmark is not an external backup or proof of restore.
- **Deployment:** this migration run did not deploy the website. Do not infer that current Development HEAD is deployed or that the custom domain serves it.

## 9. 2027-01-02 — Deployment workflow safety hardening (Development-only)

- **User approval:** the user approved Development-only deployment safety and documentation changes. This approval does not authorize a production preflight dispatch, deployment, migration, or Cloudflare configuration change.
- **Starting Development SHA:** `f9748ac18bdc2ac37310f650f07e66faab18ada8`.
- **Workflow change:** `.github/workflows/deploy-production.yml` now checks out `github.sha`, requires the selected workflow ref to be `refs/heads/Development`, and verifies the checked-out commit equals the dispatch SHA. This prevents a moving Development branch from changing the source midway through a run.
- **Read-only production preflight added:** the workflow has a dedicated `preflight-production` operation that checks Cloudflare Pages production branch, the production D1 binding ID, Turnstile secret binding metadata (type only; never its value), the exact non-wildcard hostname allowlist, production enforcement variables, and the custom domain's attachment/validation/verification/active status. This mode performs no dependency install/build and cannot deploy. The same checks also gate `deploy-production`.
- **API permissions:** the existing `CLOUDFLARE_API_TOKEN` must have Pages Read (or equivalent Pages Metadata Read) access for the preflight endpoints. The workflow fails closed if Cloudflare does not return the expected configuration metadata.
- **Secrets and disabled features:** the Turnstile secret value is never read into output or printed. Google OAuth client secret and administrator secret are not made launch prerequisites by this preflight because optional Drive and support-report features remain disabled; this does not assert those secrets are configured.
- **Verification status:** source change only. No workflow was dispatched, no Cloudflare API request was made, no production secret/configuration was inspected, and no production deployment/migration/data operation occurred. YAML/workflow execution and live API response compatibility remain pending a separately approved manual run of `preflight-production` or another relevant operation.
