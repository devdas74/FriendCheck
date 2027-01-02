# FriendCheck — Decision Log

This file records durable product, architecture, security, privacy, cost, and operational decisions. Entries distinguish an approved direction from implementation and verification. A later change should be appended as a superseding decision; do not erase the historical record.

## 2026-12-30 — Accountless, mobile-first friendship quiz

- **Decision:** FriendCheck is a mobile-first social friendship-quiz website. Creators publish quizzes and share links; participants take quizzes without accounts; creators privately inspect results.
- **Rationale:** Keep the core social loop quick and low-friction, especially on mobile.
- **Status:** Approved product direction; implemented in Development.
- **Authority:** PRODUCT_SPEC.md, sections 1–8.

## 2026-12-30 — Free-tier Cloudflare architecture

- **Decision:** Use Cloudflare Pages Free, Pages Functions, D1 (SQLite), and Turnstile Free. GitHub Development is the working source of truth.
- **Constraints:** No payment card, billing activation, paid services, paid APIs, mandatory email/SMS, or paid identity provider under the current plan.
- **Status:** Approved; substantial implementation exists. Production state is tracked separately in OPERATIONS.md.
- **Authority:** AI_INSTRUCTIONS.md; PRODUCT_SPEC.md; docs/ARCHITECTURE.md.

## 2026-12-30 — Manual deployment and production boundary

- **Decision:** Verification and production deployment are separate. Deployment is manually triggered; no automatic production deploy on every Development commit. Production migrations, deployment, resource provisioning, DNS/nameserver changes, and billing require explicit user approval.
- **Rationale:** Prevent accidental production changes and charges while the project is still under active development.
- **Status:** Approved. Historical deployment events are recorded in OPERATIONS.md.
- **Authority:** AI_INSTRUCTIONS.md; workflow definitions.

## 2026-12-31 — Quiz privacy, recovery, and deletion rules

- **Decision:** Quizzes do not expire automatically. Deletion hides the quiz, closes submissions, and revokes creator sessions. Recovery is allowed for 30 days using the original recovery code; restored quizzes are private and closed. After the cutoff, restoration is rejected and cleanup permanently removes expired data.
- **Decision:** Private-by-link quizzes may expose the participant names/scores/leaderboard intended for link holders, but not individual answer reviews, answer keys, or creator-only data.
- **Decision:** Without strong identity, the product must not claim guaranteed person-level duplicate prevention.
- **Status:** Approved product rules; implementation is documented in PRODUCT_SPEC.md.
- **Authority:** PRODUCT_SPEC.md, sections 3–5 and 10.

## 2026-12-31 — Accountless Creator Space and multi-device linking

- **Decision:** Creator Space is the ownership boundary for creator-owned data. Multiple devices may remain active simultaneously, each with an independently revocable session.
- **Decision:** A new device's QR pairing request must be inspected and explicitly approved by an already-authorized device. Pairing credentials are temporary and one-time.
- **Decision:** A separate high-entropy recovery key is the fallback if all linked devices are lost. Recovery does not silently revoke other active devices.
- **Decision:** D1 is authoritative for synchronized creator data. Legacy quizzes require explicit per-quiz ownership proof and confirmation; never auto-merge based on a shared cookie.
- **Decision:** Personal participant history remains separate from official creator-side participant submissions. Sync defaults OFF; local import requires preview and explicit consent.
- **Status:** Approved and implemented in Development; production rollout not established by Development verification.
- **Authority:** PRODUCT_SPEC.md section 12; docs/ACCOUNTLESS_CREATOR_SPACE.md.

## 2026-12-31 — Creator Space deletion and history erasure remain unresolved

- **Decision:** Do not implement destructive Creator Space deletion or synchronized personal-history erasure until the user approves the semantics, including owned quizzes, official participant submissions, linked devices, legacy recovery credentials, and personal history.
- **Rationale:** A simple delete action could destroy creator assets or participant records unexpectedly and could leave recovery/access behaviour inconsistent.
- **Status:** Open decision / implementation prohibited until resolved.
- **Authority:** PRODUCT_SPEC.md section 13; docs/ACCOUNTLESS_CREATOR_SPACE.md.

## 2027-01-01 — Dedicated support admin inbox

- **Decision:** Keep the administrator inbox inside FriendCheck at `/admin/reports`; do not create a separate service, site, or database. Reuse the existing support report table and protected admin APIs. Public Help & Support remains the submission surface.
- **Required access model:** Server-side authorization using `SUPPORT_ADMIN_KEY`; never bundle the key in frontend code or browser storage. Admin functions include viewing reports, changing status (New / Investigating / Resolved / Closed), and permanently deleting a report.
- **Status:** Approved direction; implementation pending. Approval covers Development implementation, not production migration/deployment.
- **Authority:** User decision recorded in project conversation and external project memory.

## 2027-01-01 — Result sharing as a separate share-link direction

- **Decision:** Preferred architecture for a pure share-link result-sharing exploration: after completing a quiz, the participant's browser creates a separate result-sharing link which they send to the creator; no automatic delivery, backend, database, or central result collection is required for that concept.
- **Status:** Preferred direction for investigation/prototyping only; not approved as a replacement for the existing backend architecture or full production feature.
- **Authority:** User decision recorded in project conversation.

## 2027-01-01 — AI must reason from product purpose and preserve checkpoints

- **Decision:** AI agents must understand FriendCheck's product purpose and end-to-end user journeys before recommending or implementing a solution. They must apply common sense, independent logical reasoning, assess wider product impact, and prefer coherent, proportionate fixes over narrow patches or unnecessary complexity.
- **Decision:** Every meaningful checkpoint must be durably recorded with exact branch/SHA, scope, decisions, files, test results, workflow run IDs and tested SHAs, production actions, unresolved risks, and next step.
- **Status:** Approved and incorporated into AI_INSTRUCTIONS.md and this documentation system.
- **Rationale:** Avoid circular work, forgotten decisions, stale status, and solutions that fix a local symptom while damaging the product as a whole.

## 2027-01-01 — Staged website monetization strategy

- **Decision:** The long-term goal is to use legitimate monetization to help fund FriendCheck and LiveStagix development. Website advertising is the first route to investigate, with AdSense subject to each property's eligibility and approval. FriendCheck's core quiz flow must remain usable without payment and must never be interrupted or obscured by ads.
- **Sequence:** Improve useful content and product readiness; establish privacy-conscious measurement; verify current provider eligibility, disclosures, and hosting/domain compatibility; apply where appropriate; add restrained placements only after approval; evaluate real results before considering Premium features or sponsored quizzes. AdMob is a separate future possibility only if a native Android app is pursued.
- **Status:** Strategic direction recorded. Exact properties, eligibility, application timing, premium features/prices, and sponsorship remain unverified or hypotheses. No ad integration, payment provider, billing, subscription, or revenue is implemented/verified. This entry does not authorize account setup, billing, third-party scripts, or production changes.
- **Authority:** User-approved documentation task; [MONETIZATION_PLAN.md](MONETIZATION_PLAN.md) and PRODUCT_SPEC.md section 6.

## 2027-01-01 — Optional user-owned Google Drive backup

- **Decision:** Add an optional Google Drive backup for Creator Space data. Users may continue using FriendCheck without Google authorization.
- **Storage/access:** Use a visible FriendCheck backup folder and the narrow non-sensitive `drive.file` scope. Do not use full-Drive access or hidden `appDataFolder`.
- **Security:** Encrypt the snapshot on-device with AES-256-GCM; derive the key locally from the existing high-entropy Creator Space recovery key using HKDF-SHA-256. Google receives ciphertext only. The recovery key is required to decrypt; Google account authorization alone is insufficient.
- **Data boundary:** Back up Creator Space preferences, owned active quizzes/questions/answer keys, and official participant submissions. Include personal participant history only when its existing opt-in synchronization preference is ON. Exclude device/session/pairing credentials, recovery verifiers, OAuth tokens, and subscription entitlements.
- **Restore:** Validate/decrypt before writes, preview the restore, and restore only into an empty Creator Space. Never overwrite another Space or restore old sessions/entitlements.
- **Automation:** Manual backup plus optional best-effort automatic backup while FriendCheck is active. A browser cannot guarantee scheduled execution while closed/offline.
- **Subscription boundary:** A Google identity may be investigated later as a second optional recovery method for future entitlements, separate from Drive backup. Entitlements remain server-authoritative; Google Drive access does not grant Premium.
- **Status:** Approved product/architecture direction; implementation pending. Google Cloud OAuth configuration and Cloudflare secrets remain a later user-assisted setup step.
- **Authority:** User approval in the 2027-01-01 FriendCheck conversation; technical constraints verified against current Google Drive/OAuth documentation.

## 2027-01-01 — Google Drive backup architecture finalized after source audit

- **Browser/Drive:** User approved browser-direct Google Identity Services token flow and direct Drive API calls. No backup backend, OAuth refresh-token storage, or separate backup service. Use visible app-created folder and `drive.file`.
- **Data:** Include local quizzes, completed local attempts, saved player name, Creator Space preferences, active owned quizzes/questions/answer keys, official submissions/answers, and already-synchronized personal history even if future sync is OFF. Do not change the sync preference. Exclude transient sync state, device sessions, pairing secrets, recovery verifiers, OAuth tokens, security/support state and entitlements. Continue excluding soft-deleted quizzes.
- **Encryption:** Separate generated backup recovery code, independent of Creator Space recovery key/rotation. Show once; user saves it. Encrypt locally with a versioned KDF and AES-256-GCM. Existing Creator-Space-key-based helper is provisional and must be replaced.
- **Restore:** One authenticated bounded restore capability in the existing API. Preflight whole backup and conflicts; no silent overwrite. Same-Space restore preserves IDs/links when safe. Different-Space restore clones with new IDs/slugs and requires resharing links. Incomplete restore is hidden and resumable; bounded chunks are atomic/idempotent.
- **History limitation:** Restored official submissions require new play-session/token hashes because the export must not contain participant identity hashes. Visible results are preserved; old browser-level duplicate-prevention identity is not.
- **Approval boundary:** User approved this architecture and the different-Space clone trade-off. Development implementation is authorized. Stable, production migrations/deployments and external Google Cloud configuration remain separately gated.

## 2027-01-02 — Bidirectional user-owned Google Drive synchronization

- **Decision:** Google Drive stores only each user's own encrypted backup. The browser is a client that downloads/decrypts that user's file and submits permitted changes through the normal authenticated production API. It is never a server, host, recovery server, or service for other users. Production D1 remains the server-side authority for Creator Space data.
- **Decision:** Do not implement a separate production-wide backup system, R2 backup store, server-side Drive uploader, OAuth refresh-token storage, or production backup workflow. This supersedes any earlier proposal for server-side Google Drive backup transport.
- **Decision:** On opening Creator Space, check production sync state. Full Drive reconciliation is explicit and requires Drive authorization and the independent backup recovery code. No background sync is promised while the browser is closed.
- **Decision:** Reconcile per record. Higher valid quiz revisions and preference revisions win. Official participant submissions and opted-in personal history are append-only by stable ID. Different records may be newer on different sides and are merged. Equal-revision/different-content or identity conflicts stop sync without overwriting either side.
- **Decision:** Private/local quizzes, local attempts and saved player name remain exclusively in browser storage and the user's encrypted Drive backup. They must never be submitted to production.
- **Decision:** Synchronized personal history is included and reconciled only when the effective newer preference is ON. This supersedes the earlier 2027-01-01 backup note that included already-synchronized personal history even when future sync was OFF. Turning the setting OFF does not silently erase existing server-side history.
- **Decision:** Retain minimal deletion tombstones so stale backups cannot resurrect intentionally deleted quizzes. Tombstones contain no quiz content and remain after acknowledgement; the existing 30-day policy continues to govern quiz content and participant-row purge.
- **Decision:** If the original Creator Space is lost, the user can restore into a newly created Space. Preserve original quiz/share identities where available; generate replacement identities on collisions rather than overwriting other users' records. Restored quizzes remain private and closed.
- **Concurrency:** Use Google Drive File.version and appProperties plus a device-bound D1 sync lease and read-back ciphertext verification. The Drive version check is not an atomic compare-and-swap; the lease serializes cooperating current FriendCheck clients.
- **Status:** Approved architecture and Development implementation in progress. Migrations 0007–0009 are source-only until separately applied; no production migration, D1 write, deployment, or Stable/default-branch change is authorized by this entry.
- **Authority:** User approval in the 2027-01-02 FriendCheck conversation; implementation plan and source audit in [GOOGLE_DRIVE_BACKUP.md](GOOGLE_DRIVE_BACKUP.md).

## 2027-01-02 — Google Drive OAuth authorization-code model approved and implemented

- **Decision:** Replace the browser token-client flow with Google Identity Services authorization-code popup UX. The browser relays the one-time code to a same-origin Pages Function; the function validates the exact Origin and X-Requested-With header, applies a persistent D1 rate limit, and exchanges the code using a server-only OAuth client secret.
- **Token boundary:** Return only a short-lived access token to browser memory. Discard any refresh token returned by Google; do not persist Google access or refresh tokens. The browser continues to call the user's Google Drive directly, and Drive continues to store only the user's encrypted backup.
- **Integrity:** Correct the initial-upload expectedVersion=null condition so first-backup creation succeeds only when no backup file exists. Verify uploaded Drive media by downloading the actual stored bytes and hashing them, in addition to checking metadata fingerprint and version.
- **Supporting requirements:** Add GIS CSP origins and same-origin-allow-popups COOP, a public privacy policy linked from the app, build-time client-ID wiring, local-dev routing/environment support, and focused regression tests.
- **Status:** User-approved and implemented on Development through commit 131c7c88d95f39d31051cc8b01a98a4300db7677. Focused tests are included in Backend Verification but have not yet been run on this exact source. Google Cloud client setup and real Drive round-trip remain pending. No production secret, deployment, migration, or Stable/default-branch change occurred.
- **Authority:** User approval in the 2027-01-02 FriendCheck conversation; Google's GIS code model guide and client setup guide.

## 2027-01-02 — Launch the full website with reversible readiness gates

- **Decision:** Deploy the complete FriendCheck website rather than a privacy-policy-only shell, while temporarily locking only features that are not production-ready. Keep the core accountless quiz journey available. Each temporarily unavailable feature must show a short, truthful explanation.
- **Decision:** These launch restrictions are temporary feature-availability gates, not permanent product removals. Keep them centralized, documented, reversible, and tied to explicit readiness criteria so they can be removed when the corresponding feature is verified and its production dependencies are safely available.
- **Decision:** Creator Space/device linking/synchronized history/restore, Google Drive integration, and any other feature lacking production schema or real integration verification must remain unavailable until its specific readiness criteria are met. Do not imply Google Drive OAuth/Drive round-trip is verified.
- **Production boundary:** Production inspection run [#53284374525](https://github.com/devdas74/FriendCheck/actions/runs/53284374525) succeeded read-only on Development SHA `1c748b70d6adc67368acfa1ceb82bbccc42df05f`. It found 8 tables and migrations `0002`–`0009` pending (only `0001` recorded applied). No production data or configuration was changed.
- **Migration boundary:** Do not bypass the deployment migration guard. Production migrations and deployment remain separate actions requiring their own explicit approval. The earlier decision not to build a separate production-wide backup system remains in force; reconcile the documented backup/recovery gate before any production migration.
- **Implementation scope:** Prepare the reversible gates and user-facing explanations on Development; preserve Stable/default and production unchanged. After implementation, verify core quiz flows and that gated features cannot be entered through either UI or protected APIs.
- **Status:** Approved product/release direction; implementation pending at the time of this entry. No feature gates have yet been implemented or deployed.
- **Authority:** User approval in the 2027-01-02 FriendCheck conversation.

## 2027-01-02 — Temporary launch gates implemented on Development

- **Status update:** The reversible feature gates approved above are now implemented in Development source. Creator Space, Google Drive authorization/backup/sync, and support report submission/inbox are disabled with user-facing explanations and server-side API blocking.
- **Core quiz scope:** core quiz routes are not intentionally gated. However, production cannot yet run the current app: migrations 0002 and 0006 add columns required by ordinary quiz queries, and both remain pending in production.
- **Verification:** regression tests were added, but TypeScript/build/backend/browser verification of this exact change is still pending. Do not call the gates GitHub verified until those runs pass.
- **Re-enable criteria:** remove each feature gate only after its production schema/API dependencies are available, relevant real integrations are verified, and backend/UI regression checks pass. This is not a permanent removal.
- **Evidence:** read-only production inspection [#53284374525](https://github.com/devdas74/FriendCheck/actions/runs/53284374525); implementation checkpoint recorded in [VERIFICATION.md](VERIFICATION.md).

## 2027-01-02 — Expanded private administrator control centre

- **Decision:** Expand the existing in-product administrator direction beyond a support-only inbox. FriendCheck will have a private administrator control centre, with the support inbox as one module rather than the administrator's entire role.
- **Administrator scope:** The initial site administrator can inspect operational status and diagnostics, manage support reports, and access gated/unreleased features for private testing. Add further operational modules through the implementation plan as their safety boundaries are defined.
- **Feature testing:** An authenticated administrator may bypass public readiness gates for explicitly permitted test journeys. This must be a server-authorized, administrator-only exception; ordinary visitors continue to receive the existing unavailable UI/API responses. It must not mutate global feature flags or expose unfinished features to the public.
- **Security boundary:** Use a distinct administrator credential/session and server-side authorization. Do not repurpose SUPPORT_ADMIN_KEY as the site-wide administrator credential. Keep support API authorization compatible until migrated deliberately. Do not expose credentials in frontend bundles, URLs, persistent browser storage, logs, or analytics.
- **Data and operational limits:** Administrator access is not blanket permission to read private user/Creator Space data, decrypt user backups, impersonate users, bypass ownership checks, or disable validation, rate limits, privacy controls, migration guards, or production safety gates. Destructive user-data actions, production migrations/deployments, and global public feature enablement remain separately gated.
- **Initial access:** One primary site administrator only. Delegated administrator accounts/roles are not part of the initial implementation and require a later explicit decision.
- **Status:** Approved direction for Development implementation and documentation. No administrator portal, new credential, or gate bypass is yet implemented or production-configured.
- **Authority:** User approval in the 2027-01-02 FriendCheck conversation; extends, but does not erase, the 2027-01-01 support inbox decision.

## 2027-01-02 — Administrator entry-point and initial implementation checkpoint

- **UI decision:** Do not add an Admin tab to public navigation. Use a visually hidden footer link that is revealed on keyboard focus; show authenticated administrators a normal footer link back to the control centre. The hidden link is not an authorization control.
- **Implemented on Development:** Separate `ADMIN_ACCESS_KEY`, signed eight-hour HttpOnly cookie session, same-origin login/logout, persistent login rate limit, allowlisted server-side readiness-gate exceptions, private `/admin` control centre, `/admin/reports` support module, and administrator-only Creator Space/Drive testing entry.
- **Compatibility:** Keep `SUPPORT_ADMIN_KEY` distinct and retain legacy bearer-key support in report APIs. Remove the support-admin form from the public Help & Support page.
- **Security note:** Sessions are stateless HMAC tokens signed with `ADMIN_ACCESS_KEY`; rotating the secret invalidates them. Logout clears the current browser cookie but cannot revoke a copied token before its eight-hour expiry.
- **Status:** Source implementation committed on Development; exact-head tests/build and environment secret provisioning remain pending. No production secret, migration, feature-flag change, or deployment was performed.

## 2027-01-02 — Use one site-wide administrator key

- **Superseding decision:** Use ADMIN_ACCESS_KEY as the single required credential for all administrator access, including the support reports module and gated-feature testing. Do not require the administrator to recover or configure a separate SUPPORT_ADMIN_KEY.
- **Rationale:** The user could not locate the old support key in Proton Pass and chose the new site-wide credential rather than maintaining two independently managed keys.
- **Implementation state:** The admin login and signed session already use ADMIN_ACCESS_KEY; report APIs accept that session. They still retain an optional legacy SUPPORT_ADMIN_KEY bearer fallback. Removing that fallback and its environment binding is pending a focused compatibility cleanup; do not configure or depend on the old key.
- **Secret state:** The user reported adding ADMIN_ACCESS_KEY to the Development Cloudflare environment and saving it in Proton Pass. This configuration has not been independently inspected. Production configuration remains separate and unapproved.
- **Authority:** User decision in the 2027-01-02 FriendCheck conversation.

## 2027-01-02 — Pin production deployment to dispatch SHA and fail closed on preflight

- **Decision:** A manual production deployment must build the exact commit selected when the workflow is dispatched, and must reject dispatches that were not selected from `Development`. It must not silently follow a branch that moves while a workflow is queued or running.
- **Decision:** Provide a separate `preflight-production` workflow operation so these read-only checks can be run without a deployment. Before deployment, use read-only Cloudflare Pages APIs to check the configured production branch, expected production D1 binding, Turnstile secret binding metadata, exact non-wildcard hostname allowlist, production enforcement flags, and custom-domain active/validation/verification status.
- **Security boundary:** inspect only the Turnstile secret's binding type/presence metadata; never retrieve, echo, or log the secret value. Do not require Google OAuth or administrator secrets for the core quiz launch while their optional features remain gated.
- **Rationale:** prevent source drift and block deployment when core production dependencies or the public hostname's security policy are visibly misconfigured, without mutating production.
- **Status:** Approved by user; implemented in Development source. Workflow execution and live Cloudflare preflight remain pending. This decision does not authorize deployment.

## 2027-01-02 — QR-only device continuity, symmetric synchronization, and quiz-specific purchases

- **Status:** Approved product decision; Development implementation pending.
- **Supersedes:** The 2026-12-31 Creator Space recovery-key fallback; per-quiz recovery-code compatibility as a long-term access route; the 2027-01-01/02 optional Google Drive backup, Google OAuth, Drive restore, and Drive synchronization decisions; and the former Creator Space-level future-entitlement proposal.
- **Creator identity:** FriendCheck remains accountless. Creator Space is the ownership boundary. No conventional account, email, phone, Google identity, universal recovery key, or per-quiz recovery code is provided.
- **Device continuity:** QR pairing with explicit approval by an already-authorized device is the only way to add a device. Each device receives an independent revocable session. If all authorized devices are lost, the user loses access to the Space and its data; no alternate recovery/backdoor is offered. This consequence must be disclosed clearly.
- **Synchronization:** Successful QR pairing triggers bidirectional synchronization. The scanner and QR-displaying device have equal priority. Missing Space-owned records are added; higher valid revisions update older copies; independent append-only submissions merge by stable ID; deletions propagate by tombstone; conflicting changes are preserved and surfaced rather than silently overwritten. Pairing is not considered fully complete until sync converges; interrupted sync resumes safely.
- **Data scope:** Public and private Creator Space-owned quizzes, their questions/answer keys/settings, official participant submissions/results, and shared preferences synchronize. Personal participant history remains separate and opt-in/default-OFF. Shared-browser records are never auto-claimed; legacy quiz ownership requires explicit proof and confirmation.
- **Google Drive:** Remove Google OAuth, user-owned Drive backup/restore/sync, backup recovery codes, and related feature gates/configuration. D1 remains the server-authoritative store; it is not described as user-accessible recovery if all devices are lost.
- **Monetization:** No monthly user subscription and no user-managed licence keys. Paid capabilities are purchased per quiz and recorded as server-side entitlements attached to the quiz ID. The draft is saved before checkout; trusted server-side payment verification records the purchase idempotently and triggers automatic publication. Uncertain payments remain pending and are reconciled without asking the user to pay again.
- **Approval boundary:** The quiz-specific purchase model is an approved product direction only. No provider has been selected; payment-provider selection, fees/terms, billing activation, paid infrastructure, and checkout integration require a separate review and approval. Existing Free/no-card infrastructure constraints remain.
- **Administrator:** The previously identified public-homepage session-restoration bug remains in scope and is independent of this redesign. Administrator authentication stays separate from Creator Space and must not grant blanket user-data access.
- **Migration caution:** Existing legacy-only quizzes that cannot be attributed through an already-valid authenticated session may become unmanageable when code recovery is removed. Do not auto-assign them or silently delete them; document and verify the transition before retiring legacy routes.
- **Production boundary:** Development-only work. No production migration, deployment, data operation, billing activation, or Stable/default branch change is authorized by this decision.

## 2027-01-02 — First quiz automatically establishes Creator Space

- **Decision:** When a visitor starts their first quiz creation without an authenticated Creator Space, FriendCheck must first explain that Creator Space is accountless and has no all-devices-lost recovery. If the visitor explicitly continues, create the first Creator Space on that device and then proceed to quiz creation.
- **Decision:** Every new quiz must be created directly under the authenticated Creator Space. The server must reject new quiz creation without a valid Space session. Do not create a quiz with only a legacy per-quiz creator session or recovery code.
- **Rationale:** This avoids a separate setup task and prevents newly created quizzes from being ownerless or relying on a legacy recovery credential.
- **Status:** Approved by user on 2027-01-02; implementation pending.
- **Safety:** Create the Space before allowing quiz publication, retain the session if quiz creation subsequently fails, and never auto-claim pre-existing browser-local quizzes.
