# FriendCheck — Accountless Creator Space, QR Pairing and Bidirectional Sync

**Status:** Approved product architecture (2027-01-02); Development implementation and verification pending.  
**Repository:** `devdas74/FriendCheck`  
**Working branch:** `Development`  
**Product authority:** [PRODUCT_SPEC.md](../PRODUCT_SPEC.md)  
**AI rules:** [AI_INSTRUCTIONS.md](../AI_INSTRUCTIONS.md)  
**Runtime:** Cloudflare Pages, Pages Functions, D1 (SQLite), and Turnstile Free.

## 1. Purpose

Creator Space is FriendCheck's sole creator ownership boundary. It allows multiple authorized devices to access the same creator data without creating a conventional account. QR pairing is both the device-authorization mechanism and the trigger for bidirectional data synchronization.

This replaces the former design that combined Creator Space recovery keys, legacy per-quiz recovery codes, optional Google Drive backup, and separate Drive synchronization.

## 2. Approved product invariants

1. No conventional creator account, email, phone, password, Google identity, universal recovery key, or per-quiz recovery code.
2. The first device establishes the Creator Space.
3. Additional devices join only through a short-lived QR challenge explicitly approved by an already-authorized device.
4. Each device receives an independent, revocable server session.
5. If every authorized device is lost, access to the Space and its data is permanently lost. There is no support or provider backdoor.
6. The scanning device and QR-displaying device have equal synchronization priority.
7. Pairing completion triggers bidirectional synchronization; direction of scanning does not determine which data wins.
8. D1 remains the authoritative server store for Space ownership and synchronized creator data.
9. Only records explicitly owned by the Space may be synchronized. Shared-browser contents are not proof of ownership.
10. Google Drive backup/OAuth and all user-managed backup/restore flows are retired.
11. Personal participant history remains separate and opt-in/default-OFF.
12. Production migrations, deployment, and any paid-service activation remain separately gated.

## 3. Identity and device model

### 3.1 Creator Space

An opaque server-generated ID identifies the ownership boundary. The ID is never a credential. Every owned quiz maps to at most one Space through a server-enforced relationship.

### 3.2 Device

A device is a browser profile/device instance registered to exactly one Space. Store only a user-editable label, broad browser/device description, creation/last-seen times, and revocation state. Do not introduce invasive fingerprinting.

### 3.3 Device session

Each device receives an independent cryptographically random opaque session token. Deliver it only through a Secure, HttpOnly cookie with appropriate SameSite and Path settings. Store only a cryptographic hash in D1. Every protected request must validate session expiry, device status, Space status, and revocation server-side.

### 3.4 No recovery route

Do not issue, rotate, accept, or verify Creator Space recovery keys or legacy quiz recovery codes. If all linked devices are lost, the user cannot recover that Space. Explain this at first setup and in device-management help text. Do not retain a hidden recovery endpoint or administrator impersonation path.

Legacy credentials must be disabled through a coordinated migration. They must not be removed before the replacement Space-session authorization and quiz ownership paths are verified. Legacy quizzes can be migrated only when the creator has a valid existing session or another already-authorized ownership proof that does not reintroduce a code-based backdoor. Quizzes that cannot be safely attributed remain unclaimed; do not guess ownership.

## 4. QR pairing protocol

1. The new device requests a pairing challenge.
2. The server generates a cryptographically random, short-lived, one-time secret and stores only its hash/verifier.
3. The new device displays the QR and waits with bounded polling.
4. An already-authorized device scans the QR and inspects the request.
5. The existing device displays device details and a short visual confirmation value.
6. The user explicitly approves or rejects.
7. Approval is bound server-side to the approving device's Space and active session.
8. Completion atomically consumes the challenge and creates a new independent device/session.
9. Only after authorization succeeds does the initial synchronization begin.

The confirmation value is only a QR-substitution/mismatch check. It is not a manual login code. Pairing secrets and session tokens must never be logged or placed in public URLs.

Pairing must remain temporary, single-use, rate-limited, idempotent, and safe under concurrent requests. Rejected, expired, consumed, or approver-revoked challenges cannot be reused. A revoked device loses authority immediately.

## 5. Bidirectional synchronization model

### 5.1 Required outcome

After successful pairing, both devices must converge on the same valid Creator Space data, regardless of which device scanned the QR. Missing owned records are added; outdated records are updated from newer valid revisions; independent records are merged; conflicts are preserved.

The process is not complete merely because a device session was issued. It completes only after reconciliation, durable writes, and final manifest verification succeed. If synchronization is interrupted, the new device remains paired but the UI must clearly show synchronization pending and resume safely.

### 5.2 Data included

- Public and private Creator Space-owned quizzes.
- Quiz questions, answer keys, notes, title/description, visibility/closed/locked state, locale, cover/presentation metadata and other creator settings.
- Official participant submissions, answers, scores, leaderboard/statistics records associated with owned quizzes.
- Shared Creator Space preferences.
- Quiz-specific purchase entitlements and transaction references when that future subsystem is implemented.

Personal participant attempt history remains a separate privacy domain and is not automatically imported from browser-local history. Preserve its explicit opt-in/default-OFF control and existing separation from official quiz submissions.

Never copy device session tokens, pairing secrets, browser cookies, local storage security state, or another Space's data.

### 5.3 Inventory and comparison

For each sync:

1. Obtain an authenticated Space manifest from the server.
2. Inventory eligible local Space-owned records on the device.
3. Compare stable IDs, revisions, content fingerprints, and deletion tombstones.
4. Classify records as missing, older, newer, append-only, deleted, or conflicting.
5. Validate every local upload on the server, including ownership, schema, quiz/question relationships, answer keys, and participant result consistency.
6. Apply changes using server-side revision preconditions and a short-lived per-Space sync lease.
7. Download missing/newer server records to the local device.
8. Re-read manifests and verify convergence.

The server is authoritative for ownership and accepted revision assignment. A local record may be submitted as a candidate update, but a client-provided timestamp or revision alone must never override server state.

### 5.4 Version and conflict rules

- Record identity is a stable server-issued ID; quiz share slugs are also unique and protected against cross-Space collisions.
- Missing record on one side: add it after ownership and integrity validation.
- Higher valid revision: update the lower-revision copy.
- Same revision and same fingerprint: no operation.
- Same revision with different content: stop automatic overwrite and preserve both candidate versions for explicit resolution.
- Concurrent non-overlapping field changes may merge only where the merge is deterministic and tested.
- Conflicting changes to the same field/question/answer key must be surfaced; do not choose by scanner/responder role or wall-clock timestamp.
- Official participant submissions and answers are append-only and deduplicated by stable IDs. Existing submissions are never overwritten by sync.
- Quiz lock state is monotonic safety metadata: once locked, synchronization must not silently unlock it.
- Deletions use durable tombstones. A tombstone outranks an older active copy; restoring a deleted quiz is an explicit authenticated restore action within the retention window.
- No destructive local replacement before the server has durably accepted the change and the resulting manifest is verified.

### 5.5 Reliability and UX

- Synchronization is paginated, bounded by payload/CPU limits, and protected by a lease to prevent concurrent writers.
- Operations are idempotent and safe to retry.
- Persist a resumable sync checkpoint; do not restart from zero after a transient interruption when a safe cursor exists.
- Distinguish pairing authorization success from data synchronization success.
- Show progress and meaningful counts for records added, updated, unchanged, and conflicts.
- Keep both local and server copies until successful verification. A quota error, validation failure, conflict, network loss, or interrupted write must not silently discard data.
- Reconciliation is symmetric: test both directions with different starting inventories and revisions.

## 6. Legacy data transition

The current source includes older per-quiz creator recovery and Creator Space recovery systems. They must be removed, but data must not be blindly reassigned.

- Newly created quizzes are owned by the authenticated Creator Space from creation.
- Existing quizzes can be attached only through an already-authenticated legacy creator session or an existing authenticated Space session plus explicit user selection/confirmation.
- A browser cookie or local storage presence alone does not prove ownership.
- Legacy recovery-code endpoints and code issuance are retired after the new ownership/session path is implemented and tested.
- Unclaimable legacy quizzes remain public/private according to their current settings but are no longer manageable from an unauthenticated recovery flow. This consequence must be disclosed before the transition.
- Deleted quiz restoration remains available for 30 days only to an authenticated device session belonging to the owning Space. Restore to private/closed state.
- Personal-history local imports remain previewed and opt-in.

## 7. Google Drive retirement

Remove Google OAuth, token exchange, Drive API calls, backup encryption/recovery code, backup UI, Drive synchronization, restore staging that exists only for that feature, configuration variables, documentation and feature-gate exceptions.

Retain generic validation, quiz synchronization, revision checks, append-only submission handling, tombstones, and any restore functionality that is still required for ordinary server-side quiz lifecycle.

Do not remove a module merely because it was used by Drive; first prove it has no non-Drive callers.

## 8. Database and operational boundaries

- D1 is SQLite. Use prepared statements and D1 batch semantics; do not assume PostgreSQL locks or transactions.
- New schema changes are forward-only migrations. Never rewrite migrations already applied to production.
- A migration must be additive or include a reviewed, data-preserving table rebuild when removal is required.
- Do not run Development migrations against production.
- Do not deploy, migrate, export/restore production data, change DNS, provision paid resources, or activate billing without the specific approval required by AI_INSTRUCTIONS.md.
- No Google Drive or user-controlled external backup remains. Losing all devices is an accepted user-data loss scenario; do not describe D1 as user-accessible recovery.

## 9. Quiz-specific monetization (design only)

- No monthly subscription or user-level Premium account.
- Each purchase is an entitlement attached to one quiz ID; users do not receive or manage licence keys.
- Save quiz drafts server-side before checkout.
- Verify payment server-side, record transactions idempotently, attach the entitlement, then publish automatically.
- Pending/uncertain payment keeps the draft and order; reconcile rather than asking for another payment.
- No payment provider is selected. Provider fees, India support, refunds/disputes, webhook reliability and Free-tier compatibility require a separate review and explicit approval before integration.

## 10. Administrator session boundary

Administrator authentication remains separate from Creator Space. A valid signed administrator session must be checked on every application load, including public routes, so admin-only testing access survives homepage reload. Expiry/logout must revoke it immediately. Never persist admin authentication as a client-only flag or expose user Space data by virtue of being an administrator.

## 11. Required verification

### Pairing

- QR approval required; scan/inspect alone grants no access.
- Expiry, replay, concurrent completion, rejection, approver revocation, and device revocation all fail closed.
- Both scanning directions work.

### Synchronization

- Missing quizzes/records transfer in both directions.
- Newer revisions replace older copies in both directions.
- Equal revision/equal content is a no-op.
- Equal revision/different content is preserved and surfaced.
- Non-overlapping edits merge only when safe.
- Conflicting edits never silently overwrite.
- Append-only participant submissions merge by stable ID.
- Tombstones prevent resurrection on stale devices.
- Interrupted sync resumes idempotently.
- Final manifests converge before UI reports complete.
- Local storage quota and server validation failures preserve both copies.

### Security and ownership

- Cross-Space reads/writes fail.
- Shared-browser records are not auto-claimed.
- Legacy recovery endpoints and code issuance no longer authorize access.
- No Google OAuth/Drive runtime or secrets remain.
- Public feature gates remain closed unless separately approved.
- Admin session restore works on public reload without granting public admin access.

### End-to-end

1. Device A owns quizzes X and Y; Device B has only quiz Z within the same Space.
2. Pair B to A and approve.
3. After sync, both devices contain X, Y and Z with the newest non-conflicting revisions.
4. Repeat with B initiating the QR and A approving; outcome is equivalent.
5. Delete X on one device, sync, and prove X does not reappear on the other.
6. Interrupt synchronization mid-transfer, resume, and verify exact convergence.
7. Introduce simultaneous conflicting edits and verify both are preserved for resolution.

## 12. Completion criteria

The redesign is complete only when:

- Creator Space session is the sole creator authorization boundary.
- All recovery-key and per-quiz recovery authentication routes are removed or fail closed.
- Google Drive/OAuth/backup feature is fully retired.
- QR pairing automatically triggers symmetric bidirectional sync.
- Public/private owned quiz data and official participant records converge safely.
- No silent data loss occurs on conflict, interruption, or quota failure.
- Focused tests and approved existing GitHub verification workflows pass on the exact final Development SHA.
- Documentation reflects implemented and verified behaviour separately.
- No production deployment or migration is inferred from Development verification.
