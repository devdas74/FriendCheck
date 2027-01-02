# FriendCheck — User-Owned Google Drive Backup and Bidirectional Sync

**Implementation status:** Bidirectional sync remains covered by Backend Verification #38 and UI Verification #26 on their exact historical SHAs. OAuth/Drive hardening and the first-upload/read-back corrections are implemented on Development at `47e26fa23b45b707c0dbb4f2a9397531b77aab43`; focused tests are included in Backend Verification but exact-head GitHub verification is pending. Real Google consent/Drive API round trip, separate-Space restore drill, and production rollout remain unverified. Do not describe the feature as end-to-end Google-verified or production-ready.
**Working branch:** Development  
**Core API:** /api/creator-space/sync-state and /api/creator-space/restore  
**Migrations:** 0006 (restore base), 0007 (deletion tombstones), 0008 (per-Space sync leases), 0009 (clear matching tombstone on quiz recreation)

## Architecture and trust boundary

- Google Drive stores only the user's own encrypted backup. It is not a FriendCheck server, shared database, hosting node, recovery server, or service provider for other users.
- The browser is a client. It downloads and decrypts the user's Drive file, compares it with authenticated production data, submits permitted changes through the normal production API, and uploads the resulting encrypted snapshot.
- Production D1 remains the server-side authority for Creator Space data. Drive is the user's independent recovery/synchronization copy.
- No production-wide backup system, R2 backup store, server-side Drive uploader, OAuth refresh-token storage, or production backup workflow is part of this design.
- Google authorization uses GIS authorization-code popup UX. The browser sends the one-time code to a same-origin Pages Function that validates the exact Origin and X-Requested-With header, applies a persistent D1 rate limit, and exchanges the code using a server-only client secret. The endpoint returns only a short-lived access token and discards any refresh token. The browser keeps the token in memory and continues to call Drive directly.
- Google authorization is optional. FriendCheck remains usable without connecting Google Drive.
- No synchronization runs while the browser is closed. The page checks production state when the Creator Space view opens; a full Drive reconciliation requires an explicit user action, a Drive authorization token, and the independent backup recovery code.

## Backup creation and synchronization flow

1. The user creates the first encrypted backup and saves its independent recovery code. The initial-create action refuses to overwrite an existing Drive file.
2. For subsequent updates, the user enters the existing recovery code and chooses Sync with Drive.
3. The client acquires an authenticated, device-bound, short-lived D1 sync lease for the Creator Space.
4. It downloads the visible FriendCheck backup file, reads its Google Drive File.version, decrypts and validates the snapshot, and creates a current production snapshot.
5. It reconciles each record independently. No writes occur if the planner finds equal-revision/different-content or identity conflicts. Private local-data conflicts are also checked before production writes.
6. Drive-newer records are applied through authenticated, lease-checked APIs. Production-newer records are included in the next Drive snapshot. Changes to different records on both sides are merged.
7. The client merges private/local data locally, encrypts the final snapshot, uploads it with the expected Drive file version, checks the returned metadata fingerprint/version, downloads the actual stored media bytes, and hashes those bytes against the ciphertext fingerprint.
8. Only after successful Drive verification does the client acknowledge the included production deletion markers. The lease is released in a finally path and also expires automatically if the browser closes.

The existing manual backup action is for creating the first file only. It must not replace an existing backup with a device-local snapshot. Existing backups are updated through reconciliation.

## Reconciliation rules

- **Creator Space quiz content and metadata:** compare the server-issued per-quiz revision. The higher valid revision wins. Question changes are rejected when the quiz has submissions or is locked.
- **Creator Space preferences:** compare the Space preferences revision.
- **Quiz lock state:** monotonic safety metadata, not part of the quiz content revision. A lock on either side is retained; synchronization never silently unlocks a quiz.
- **Official participant submissions:** append-only by stable submission ID. Existing identical records are no-ops. A reused ID with different content, answers, score, or quiz identity is a conflict; records are never overwritten.
- **Synchronized personal history:** append-only by stable record ID and immutable-content fingerprint.
- **Deletion:** a newer deletion tombstone wins over an older active quiz and prevents stale backups from resurrecting it. A newer active quiz revision may supersede an older deletion marker. Same-ID/different-slug identities are conflicts.
- **Different records:** if Drive is newer for one record and production is newer for another, apply the Drive-newer record(s), then build the final backup from the resulting production state.
- **Equal revision, different content:** stop without overwriting either side. The user must resolve the conflict; the system does not guess.
- **Retries:** writes are revision-checked, append-only operations are idempotent, and interrupted syncs can be retried. A partial server-side application is safe to retry; the next production snapshot is reconciled again before upload.

## Private/local data boundary

- Private/local quizzes, local attempts, and the saved player name remain client-side data. They are merged in the browser and stored only in the user's encrypted Drive backup and local browser storage.
- Private/local data is never included in production restore payloads or sent to D1.
- If the same local quiz ID has different content at the same local record version, or a private attempt ID has different content, sync stops rather than overwriting.
- If two devices have different non-empty saved player names, sync stops and asks for manual resolution rather than silently choosing one.

## Personal-history opt-in

- Synchronized personal participant history is included in snapshots and reconciled only when the effective newer Creator Space preference has Sync personal history = ON.
- If the newer preference is OFF, personal-history records are not uploaded to Drive or production as part of synchronization. Existing server-side personal-history rows are not silently erased by turning the preference OFF.
- This supersedes the older backup note that included already-synchronized personal history even when future sync was OFF.

## Deletion tombstones and retention

- Migration 0007 creates minimal per-Space deletion markers and backfills already soft-deleted quizzes.
- A marker records the quiz ID, slug, deletion revision, deletion time, and Drive acknowledgement time. It contains no quiz text, questions, answers, or participant data.
- Markers remain after acknowledgement so an older or separately retained backup cannot resurrect a quiz after the current Drive file has synchronized the deletion.
- The marker is cleared if the same quiz identity is restored. Migration 0009 also clears it when a purged quiz is recreated with the same ID and slug.
- Quiz content and participant rows continue to follow the existing 30-day recovery/purge policy. The minimal marker is separate metadata needed for synchronization correctness.

## Complete Creator Space loss

- If the original Creator Space no longer exists, the user can create a new Space and restore/synchronize the Drive backup into it through the normal authenticated production API.
- Clone restoration preserves original quiz IDs, share slugs, question IDs and submission IDs when those identities are available in the target.
- If an identity collides, the existing clone-identity logic generates a replacement identity rather than overwriting another user's record. The resulting production snapshot becomes the new Drive synchronization baseline.
- Restored quizzes follow the existing safety policy: private and closed. A same-Space missing quiz is restored safely and assigned a newer revision so that the safety state is reflected back into Drive.

## Google Drive concurrency and verification

- The client uses Google Drive API v3 File.version, not modifiedTime alone.
- Drive appProperties store a ciphertext fingerprint, snapshot fingerprint, format version and the version observed before upload. These values are metadata only; the backup content remains encrypted.
- A read-before-write version check rejects stale uploads. After upload, the client confirms the file version advanced and the metadata fingerprint matches, then downloads the actual stored media and independently hashes its bytes against the uploaded ciphertext. Metadata alone is not treated as proof of media integrity.
- Migration 0008 adds a 15-minute lease per Creator Space, bound to the authenticated device. The browser renews it during long syncs. Sync write and acknowledgement APIs require the active lease.
- The lease serializes cooperating current FriendCheck clients. It is not a Google Drive atomic compare-and-swap; the expected-version check and D1 lease are used together to prevent stale cooperating devices from overwriting each other.

## OAuth authorization

- The browser requests authorization only after an explicit user action. The OAuth scope remains the narrow Google Drive drive.file scope.
- The same-origin code-exchange endpoint rejects mismatched origins, missing X-Requested-With, unsupported content types, oversized requests, and excessive per-IP exchanges.
- The client secret exists only in server-side environment configuration. The code exchange returns access_token, expires_in and token_type; any refresh token is discarded. No Google access or refresh token is persisted.
- The frontend client ID is supplied as the VITE_GOOGLE_CLIENT_ID build variable. The Worker uses GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET. See [GOOGLE_OAUTH_SETUP.md](GOOGLE_OAUTH_SETUP.md).
- The public privacy policy is served at /privacy/ and linked from the app footer. Static Pages and Worker HTML policies include Google's GIS CSP origins and same-origin-allow-popups COOP.

## Encryption and size limits

- Backup recovery code: locally generated, independent of the Creator Space recovery key. It never leaves the browser.
- Key derivation: HKDF-SHA-256.
- Encryption: AES-256-GCM with authenticated envelope metadata.
- Envelope version: 3; gzip compression before encryption.
- Maximum uncompressed JSON snapshot: 64 MiB.
- Maximum compressed payload before encryption: 16 MiB.
- The snapshot schema also bounds collection sizes. If a byte ceiling is exceeded, export stops before upload.
- Drive receives ciphertext only. FriendCheck APIs receive only the Creator Space data required for the authenticated restore/sync operation; private local data is excluded.

## Verification checklist

- [ ] TypeScript validation, lint, production build and Pages output validation.
- [ ] Local D1 migration sequence through 0009.
- [ ] Backend unit/runtime/security tests, including migration backfill, tombstone retention/recreation, lease contention/expiry, quiz revision checks, question-lock protection, append-only submissions, personal-history opt-in, retry idempotency, OAuth origin/CSRF/secret handling, and first-upload/media-read-back tests.
- [ ] Reconciliation tests: Drive newer, production newer, mixed-record changes, equal-revision/different-content conflict, tombstone-vs-quiz precedence, same-ID/different-slug conflict, local-only conflicts, and personal-history opt-in precedence.
- [ ] UI Verification on desktop and mobile, including first-backup-only behaviour, production state check, explicit sync, conflict display, cancellation and interruption/retry.
- [ ] Real Google OAuth and Drive API create/download/version-check/upload/actual-media-read-back flow with a configured test OAuth client.
- [ ] Full-Space recovery into a new Space, including identity preservation and collision fallback.
- [ ] Verify private local data never appears in production API requests or D1.
- [ ] Run Backend Verification and UI Verification against the exact final Development SHA and record their run IDs and tested SHAs.

No production migration, production D1 write, production deployment, Cloudflare resource change, billing action, or Stable/default-branch edit is included in Development implementation or verification.

## Source-audit correction — Creator Space identity boundary (2027-01-02)

- Ordinary **Sync with Drive** now requires the backup's `sourceSpaceId` to equal the authenticated production snapshot's Creator Space ID.
- The check runs immediately after both snapshots are read and before local browser data is merged/applied or any production write is attempted.
- A backup from another Space must use the separate **Restore backup** flow, which performs the existing restore preflight and explicit confirmation. Sync must not mix preferences, tombstones, or records across Space identities.
- Regression coverage: same-Space identity is accepted; different or missing source identity is rejected.
- This is a fail-closed refinement of the approved ownership boundary, not a change to the product's recovery model.

- Auto Format #634 [passed](https://github.com/devdas74/FriendCheck/actions/runs/53257832499); formatter reported the new sync test unchanged and made documentation-only whitespace cleanup. The source/test checkpoint is `c84a4a2e87b2ec6022060833bcf4d69b6a7880be`. Backend Verification and UI Verification on the corrected source remain pending.

## Verification checkpoint — 2027-01-02

- Backend Verification #38 passed on Development SHA `3f71278c1803727c718570dc176058e291cc600e`, including the cross-Space `sourceSpaceId` guard and regression tests.
- UI Verification #26 passed on Development SHA `ffe5c121e9198a66d37c4ca30b2a973bfe2f39dc`, confirming the repaired desktop/mobile Creator Space and Drive-panel journey.
- The UI correction changed test setup only; application source was unchanged after Backend #38. Current documentation reconciliation is based on Development HEAD `7faf0663b978a9258af7a9f865ff25fba574ead1` and changes documentation only.
- Real Google OAuth and Drive API operations have not yet been exercised. The next step is to inspect the current OAuth implementation and derive the exact test-project/client configuration from source, then run the controlled Drive round trip.
