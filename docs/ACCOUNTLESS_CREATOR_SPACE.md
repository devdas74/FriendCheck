# FriendCheck — Accountless Creator Space and Multi-Device Architecture

**Status (2027-01-01):** Approved design and corrective phases 0–5 are implemented on Development. Latest Backend and UI Verification passed on source SHA `bf5738a954af2e6c782a8cf84703362ce9fb22e6`; later commits before this documentation revision changed only the read-only production inspection workflow. This is not production deployment verification. Production migration state for Creator Space migrations remains unverified; see docs/OPERATIONS.md and docs/VERIFICATION.md.  
**Repository:** devdas74/FriendCheck  
**Working branch:** Development  
**Product authority:** PRODUCT_SPEC.md  
**Execution authority:** IMPLEMENTATION_PLAN.md and AI_INSTRUCTIONS.md  
**Runtime:** Existing Cloudflare Pages, Pages Functions, D1, and Turnstile architecture.

## 1. Purpose and scope

FriendCheck currently provides accountless quiz creation and per-quiz creator recovery. The next foundational project is to introduce a unified, accountless Creator Space through which a creator can access their creator-owned data from multiple devices.

A Creator Space is one ownership boundary. Users can link multiple devices, keep them simultaneously usable, synchronize creator data through the server, revoke devices independently, and recover access using a separate recovery key if every linked device is lost.

This is a complete identity, ownership, recovery, migration, and synchronization project—not merely QR login.

### Out of scope

- Payment processing, subscriptions, pricing, billing, or Premium implementation.
- Mandatory email, phone number, password, or conventional registration.
- Third-party identity providers.
- Paid infrastructure or paid synchronization services.
- Production deployment, production D1 migration, DNS changes, or Cloudflare account changes without separate explicit approval.

The architecture must remain compatible with the existing Cloudflare Free target. If a required capability cannot be delivered reliably within that constraint, ChatGPT must report the blocker and alternatives rather than silently introducing a paid dependency.

## 2. Approved product decisions

These are authoritative decisions:

1. A Creator Space is the unified ownership identity for a creator's data.
2. One Creator Space can have multiple simultaneously active devices.
3. Each linked device has its own independently revocable authentication session.
4. Creator-owned data is shared across linked devices and authoritative on the server.
5. Users can inspect linked devices and revoke one device or all other devices.
6. If every linked device is lost, the recovery key is the fallback.
7. A new device is paired by scanning a temporary QR code and approving the request from an already-authorized device.
8. Scanning alone never authorizes a device; explicit approval is required.
9. QR credentials are temporary, single-use, and separate from the permanent recovery key.
10. Existing per-quiz recovery codes remain functional during migration and compatibility.
11. Existing quizzes are not automatically grouped because they share a browser cookie or creator session.
12. Users explicitly select and prove ownership of legacy quizzes before attaching them to a Creator Space.
13. Personal participant attempt history remains distinct from creator-side participant submissions and dashboards.
14. Browser-local data migration is explicit, validated, and safe to repeat.
15. D1 is authoritative for Creator Space identity, ownership, devices, and synchronized creator data.
16. Future Premium entitlements will belong to the Creator Space, not a device, cookie, or individual quiz. No Premium or payment system is implemented in this project.

## 3. Identity and ownership model

Keep four concepts separate.

### 3.1 Creator Space

The durable ownership boundary, identified by an opaque server-generated identifier. The identifier is not a credential and must never grant access by itself.

### 3.2 Device

A registered browser/device associated with exactly one Creator Space. Store only useful, privacy-conscious metadata: a user-editable label, broad device/browser description where available, creation time, last-seen time, and revocation state. Avoid invasive fingerprinting.

A browser profile may be treated as a device instance. Clearing its cookies may require recovery or relinking; do not claim that hardware identity can be reliably recognized.

### 3.3 Device session

An independently issued bearer credential for one registered device. It is not the Creator Space identity and must not be shared between devices.

Use cryptographically secure opaque random tokens. Deliver them only through appropriately configured Secure, HttpOnly cookies. Persist only a cryptographic hash/verifier in D1. Enforce expiry and revocation server-side on every protected request.

### 3.4 Quiz ownership

A quiz belongs to at most one Creator Space once claimed or created under the new model. Use an additive nullable ownership reference or equivalent relationship during transition. Existing quiz recovery and creator-session relationships must remain usable during migration.

Do not infer that every quiz accessible through one legacy cookie belongs to the same person. A legacy browser may contain unrelated quizzes.

## 4. Creator Space lifecycle

Support these lifecycle stages:

1. Creation: a user creates a Creator Space; the first browser becomes its first registered device.
2. Normal use: the device session authorizes Creator Space operations.
3. Additional device linking: an already-authorized device approves a pairing request from a new device.
4. Device management: the user can inspect, rename, and revoke linked devices.
5. Recovery: a user who has lost all devices proves possession of the recovery key and registers a new device.
6. Recovery-key rotation: the user deliberately replaces the recovery key; the previous key becomes invalid.
7. Closure/deletion: define these semantics separately before implementation because they affect ownership, retention, participant records, and restoration. Do not invent destructive deletion behavior as part of device linking.

A Creator Space may exist while some legacy quizzes remain unclaimed and accessible through their existing recovery mechanisms.

## 5. Device pairing protocol

### 5.1 New-device initiation

1. The unauthenticated device requests a pairing challenge.
2. The server generates a cryptographically random one-time pairing secret.
3. Only a hash/verifier of that secret is stored.
4. The challenge is bound to a server-side pending record and has a short expiry, targeting approximately two minutes.
5. The response provides a QR payload and a short human-readable confirmation code.
6. The new device displays useful, privacy-conscious device details and waits for completion using bounded polling or another suitable low-cost mechanism.

The QR payload must not contain a permanent device session, Creator Space recovery key, quiz recovery code, or other long-lived credential. Avoid placing secrets in navigable URLs where they can leak through history, referrers, screenshots, or logs. Choose and document a transport that minimizes exposure.

### 5.2 Approval on an existing device

1. The authorized device scans the QR code or enters the short code manually.
2. The server resolves the pending challenge without granting access.
3. The authorized device displays the requesting device details and confirmation code.
4. The user explicitly approves or rejects the request.
5. The server binds approval to the Creator Space authenticated by the approving device.
6. The pending challenge transitions atomically to an approved or rejected terminal state.
7. The new device receives its own independent session only after successful approval and challenge completion.

A user must be able to identify which device is requesting access. The confirmation code helps detect QR substitution and mismatched requests; it does not replace server-side authorization.

### 5.3 Pairing invariants

- Challenge credentials are unpredictable, short-lived, single-use, and stored hashed.
- A challenge can be approved only by an authenticated device.
- Approval is bound to the approving device's Creator Space; the new device cannot choose a Creator Space ID.
- Rejected, expired, completed, and revoked challenges cannot be reused.
- Pair completion is idempotent and safe under retries.
- Concurrent approval/completion attempts cannot create duplicate device sessions.
- Polling is bounded by expiry and rate limits; no unbounded high-frequency loop.
- Errors must not disclose unnecessary Creator Space existence information.
- Pairing secrets, QR payloads, recovery keys, and session tokens must never be logged.
- Provide a manual short-code fallback if camera scanning is unavailable.

## 6. Device management and revocation

The Creator Space interface should list linked devices with:

- Device label and broad device/browser description.
- Date linked and last active time.
- Current-device indicator.
- Active, revoked, or expired status.

Support renaming a device, revoking one selected device, and revoking all other devices while retaining the current session. A separate all-device revocation action may be offered with explicit confirmation.

Revocation must be authoritative in D1 and checked on every protected request. Hiding a device in the UI or clearing a cookie is not revocation. A revoked device's old cookie must stop authorizing requests.

Normal device revocation must not accidentally strand a user. The recovery key remains the fallback. Recovery must not silently revoke other devices unless the user chooses that action or a clearly documented security rule requires it.

## 7. Recovery key

The recovery key is a high-entropy fallback credential, not a normal login token or device session.

Requirements:

- Generate it with a cryptographically secure random source.
- Show it once at creation and again only through deliberate rotation.
- Explain that anyone possessing it may recover the Creator Space.
- Encourage offline/private storage without requiring a third-party account.
- Store only a verifier using a suitable password-hardening or keyed-hash design compatible with Workers runtime constraints.
- Never put it in a URL, QR code, browser logs, analytics, or ordinary application logs.
- Apply persistent rate limits and abuse protection.
- Use generic failure responses that do not disclose whether an identifier exists.
- Rotation invalidates the previous key.
- Recovery creates a new independently authenticated device and does not automatically erase other devices.
- Let the user inspect and revoke devices after recovery.

ChatGPT must select encoding, entropy, verifier parameters, lockout policy, and API design after inspecting existing cryptographic and rate-limit helpers. Reuse proven utilities where suitable; do not copy an unsuitable algorithm merely for consistency.

If the recovery key is lost and no linked device remains, there is no email/phone backdoor. State this limitation plainly.

## 8. Creator-owned data synchronization

D1 is the source of truth. Do not build peer-to-peer synchronization or maintain competing authoritative copies of creator data in local storage.

Data in scope:

- Quizzes and presentation settings.
- Questions, choices, and answer keys (creator-only).
- Quiz lifecycle settings such as open/closed and visibility.
- Participant submissions and answer records.
- Scores, durations, leaderboards, and statistics.
- Creator Space preferences.
- Future Creator Space-level entitlements for data-model compatibility only; no billing implementation.

For every creator operation:

1. Authenticate the device session.
2. Resolve its Creator Space server-side.
3. Verify the requested resource belongs to that Space.
4. Validate input using strict server-side schemas.
5. Apply operations atomically where ownership or concurrency invariants require it.
6. Return authoritative server state or a revision/version marker.

A client must never select another Creator Space by submitting an arbitrary ID or gain access from an untrusted local cache.

Use ordinary API refresh or another low-cost mechanism appropriate to the current app. Do not add paid realtime infrastructure or aggressive polling.

Introduce a reliable update/version strategy where simultaneous editing could cause lost updates. A stale client must not silently overwrite a newer server version. Define whether a conflict is rejected with the current server version, safely merged for independent fields, or resolved through explicit user action. Do not use last-write-wins for sensitive or structurally conflicting quiz edits without a documented reason.

Keep existing question-locking and submission fairness rules intact. Protect answer keys from public and participant endpoints.

Personal participant history is a separate data domain. It must not be merged into creator dashboards or participant records merely because the browser is linked to a Creator Space.

## 9. Legacy quiz migration and claiming

The existing system uses per-quiz recovery codes and creator-session relationships. Preserve them during transition.

Claim flow:

1. The user opens the Creator Space legacy-quiz claim area.
2. The user identifies a quiz using its supported identifier/link and proves ownership through an existing authorized creator session or the quiz's existing recovery mechanism.
3. The UI clearly identifies the quiz being claimed.
4. The user explicitly confirms attachment to the current Creator Space.
5. The server verifies authorization and performs the ownership change atomically.
6. The quiz appears in the Creator Space on all linked devices.

Required invariants:

- Never bulk-claim all quizzes from one browser cookie without individual proof and selection.
- Never infer common ownership from a shared browser, IP address, or creator session that covers multiple quiz IDs.
- A quiz can be attached to at most one Creator Space.
- Claiming is idempotent.
- A quiz already attached to another Creator Space cannot be claimed through the legacy path by a different Space.
- A failed or interrupted claim must not leave partial ownership changes.
- Existing per-quiz recovery remains available during the compatibility period.
- Claiming must not invalidate old recovery codes as a side effect unless a separately approved migration rule requires it.

ChatGPT should determine how the legacy recovery code is retained after a successful claim. The safe initial direction is to keep the legacy recovery path functional during migration while Creator Space authorization becomes the normal path. Deprecation requires a separate migration and communication plan.

## 10. Browser-local data migration

Inspect current and historical browser-local storage before implementation. Known categories include personal participant attempt history and a saved participant/player name. Legacy custom-quiz storage helpers may also exist, although some may no longer be used by the main UI.

Classify each key by owner and purpose before migration:

- Creator-owned data belongs in Creator Space only after explicit import/claim.
- Personal participant history remains personal and separate from creator-side submissions.
- Convenience preferences, such as a saved player name, may be synchronized only if the experience and privacy implications are clear.
- Obsolete or unused keys should not be migrated merely because they exist.

Import requirements:

- Explain the categories and approximate amount of data before import.
- Let the user explicitly start import.
- Validate every record server-side; local data is untrusted.
- Deduplicate with stable identifiers or a defined content/provenance key.
- Preserve timestamps and provenance where meaningful.
- Make retries safe and idempotent.
- Do not overwrite newer server data with stale local data.
- Report imported, skipped, and rejected records.
- Handle partial failures without corrupting existing records.
- Do not imply that data cleared before import can be recovered.

Never merge personal attempt history with creator-owned participant records.

## 11. Proposed database model

This is a logical schema, not a mandate to use exact names. ChatGPT must inspect the current migration and choose a minimal, normalized additive schema with suitable foreign keys, uniqueness, indexes, constraints, and transactional behavior.

| Logical entity      | Purpose                                | Important properties                                                                                               |
| ------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Creator Space       | Unified ownership identity             | Opaque ID, creation/update timestamps, lifecycle state                                                             |
| Device              | Registered browser/device              | Space FK, label, broad metadata, created/last-seen timestamps, revoked state                                       |
| Device session      | Independent device authentication      | Device FK, hashed opaque token, created/expiry/revocation timestamps                                               |
| Recovery verifier   | Recovery-key verification and rotation | Space FK, verifier/salt or key version, created/rotated timestamps, status                                         |
| Pairing challenge   | Pending QR/manual pairing              | Hashed one-time secret, expiry, confirmation code, status, requester metadata, approval and consumption timestamps |
| Creator preferences | Space-level preferences                | Space FK, validated fields or payload, update/version metadata                                                     |
| Quiz ownership      | Creator Space ownership of quizzes     | Quiz FK and Space FK, unique quiz ownership, migration provenance/timestamps                                       |

Possible names include creator_spaces, creator_devices, creator_device_sessions, creator_space_recovery, device_pairings, and creator_preferences. These are illustrative. Avoid redundant tables if existing structures can be extended safely.

Migration rules:

- Use a new numbered SQL migration; never rewrite an already-applied initial migration.
- Preserve existing creator_sessions, per-quiz recovery hashes, and quiz/attempt records.
- Add nullable ownership references or an equivalent relation so legacy quizzes can remain unclaimed.
- Add uniqueness and foreign-key rules preventing a quiz from belonging to multiple Spaces.
- Index device lookup, session hash lookup, active challenge expiry, and ownership queries as appropriate.
- Respect D1/SQLite constraints and transaction semantics; do not assume PostgreSQL locking or syntax.
- Test against a copy of the current schema and representative synthetic data.
- Document rollback limitations. Ownership migrations may require forward repair rather than destructive rollback.

## 12. Logical API capabilities

Exact route names and request shapes are ChatGPT's implementation decisions. The API must provide equivalent server-enforced capabilities:

| Capability          | Operation                                        | Authorization                                            |
| ------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| Create Space        | Create Creator Space and first device            | Unauthenticated, protected by validation and rate limits |
| Current Space       | Read current Space summary                       | Active device session                                    |
| List devices        | List devices in current Space                    | Active device session                                    |
| Rename device       | Change device label                              | Active session; same Space                               |
| Revoke device       | Revoke one device                                | Active session; same Space                               |
| Revoke others       | Revoke all other devices                         | Active session; same Space                               |
| Start pairing       | Create pending challenge                         | New device, unauthenticated                              |
| Inspect pairing     | Resolve challenge for approval                   | Existing active device                                   |
| Approve/reject      | Transition pending challenge                     | Existing active device                                   |
| Complete pairing    | Consume approved challenge and issue new session | New device with pairing proof                            |
| Set/rotate recovery | Create or rotate recovery verifier               | Active device session                                    |
| Recover Space       | Verify recovery key and register new device      | Recovery credential                                      |
| Claim legacy quiz   | Attach verified legacy quiz                      | Active Space session plus legacy ownership proof         |
| Import local data   | Validate and import selected local data          | Active Space session                                     |

Every endpoint must enforce authorization server-side, validate request bodies strictly, use same-origin/CSRF protections for state-changing browser requests, apply suitable rate limits, and avoid leaking credentials or cross-Space existence information.

## 13. Security and privacy threat model

ChatGPT must produce and test a threat model covering:

- Pairing credential theft, replay, QR substitution, and wrong-device approval.
- Pairing race conditions and duplicate completion.
- Unauthorized self-approval.
- Session theft, fixation, expiry bypass, and revocation bypass.
- Cross-Space object access (IDOR).
- Recovery-key brute force, leakage, and rotation races.
- Legacy quiz ownership takeover or accidental bulk claiming.
- Stale data overwrite and concurrent edits.
- Forged or malicious browser-local import payloads.
- CSRF, origin confusion, oversized payloads, and rate-limit bypass.
- Secret leakage through logs, analytics, referrers, browser history, or errors.
- Device metadata becoming invasive fingerprinting.

Extend existing protections where applicable: Secure HttpOnly cookies, SameSite policy, same-origin validation, strict schemas, prepared statements, cryptographic randomness, hashed credentials, D1-backed rate limiting, Turnstile for suspicious/high-risk operations, and no-store responses for sensitive APIs.

Authentication and authorization are separate: a valid device session authenticates a device, but each requested quiz and operation must still be checked against that session's Creator Space.

Do not expose answer keys to participants or public endpoints. Keep participant privacy disclosures accurate. Device labels and metadata are visible only to the Creator Space owner.

## 14. Free-tier and operational design

Stay within the existing Cloudflare Pages, Pages Functions, D1, and Turnstile architecture.

- No paid database, identity provider, realtime sync, email/SMS, or billing.
- Avoid persistent high-frequency polling. Pairing uses bounded polling with sensible backoff and expiry.
- Keep D1 operations efficient and batch related writes where atomicity is needed.
- Design bounded cleanup for expired pairing challenges and expired/revoked sessions.
- Cleanup must be safe to run repeatedly.
- Do not assume the scheduled cleanup Worker is deployed in production; verify operational status separately.
- Do not store pairing challenges or sessions in process memory; isolates are ephemeral.
- Use D1 as the durable coordination point across isolates.
- Keep secrets in server-side bindings only.
- No new Cloudflare resource provisioning or production configuration changes as part of documentation or Development implementation.

## 15. Remaining implementation sequence

ChatGPT owns the remaining implementation on Development. The initial Creator Space foundation is committed; do not repeat completed work. Follow the corrective sequence below and adjust only where source inspection demonstrates a dependency:

1. **Phase 0 — documentation and ownership handoff:** reconcile the specification, implementation plan, architecture, verification record, and AI instructions with the pushed Development baseline.
2. **Phase 1 — pairing integrity:** invalidate approved outstanding pairings when their approver is revoked; enforce active-approver checks atomically; add decision rate limits and revocation/race regression tests.
3. **Phase 2 — session lifecycle:** implement rolling 30-day inactivity expiry, accurate active/expired/revoked status, valid-session device counts, and safe cookie refresh that cannot revive revoked credentials.
4. **Phase 3 — camera QR scanning:** add explicit user-initiated camera scanning with rear-camera preference, reliable track cleanup, and manual fallback. Scanning only inspects; approval remains explicit.
5. **Phase 4 — personal data synchronization:** keep personal attempts separate from creator participant records; add opt-in personal-history sync (default OFF), explicit preview/import, server validation, deduplication, pagination, and retry-safe outbox. Synchronize the saved display-name preference across linked devices.
6. **Phase 5 — import integrity and UX:** make import ledger/preference writes race-safe and idempotent, reject malformed or stale values, and clarify legacy per-quiz access versus Creator Space device revocation.
7. **Phase 6 — verification and readiness:** run focused/full local tests, frozen dependency install, desktop/mobile browser checks including real Android camera behavior, inspect the final diff, then request approval for the existing manual verification workflow if needed. Production D1 migration/deployment remains separately gated.

Do not start payments or Premium implementation as a shortcut for Creator Space identity.

## 16. Required verification

Automated tests must cover at least:

### Identity and isolation

- Space creation and first-device registration.
- Independent sessions for two devices.
- Session expiry and revocation.
- Cross-Space access denial for every protected resource class.

### Pairing

- Successful QR and manual-code pairing.
- Approval required; scan alone grants nothing.
- Wrong confirmation code.
- Expired, rejected, consumed, malformed, and replayed credentials.
- Concurrent approval and completion.
- Interrupted request and idempotent retry.
- Pairing bound to the approving Space.

### Device management

- List and rename own devices.
- Revoke one device and prove its old cookie is rejected.
- Revoke other devices while retaining the current session.
- Cannot revoke another Space's device.

### Recovery

- Successful recovery on a new browser.
- Invalid key and generic failure behavior.
- Persistent rate limiting and lockout.
- Rotation invalidates old key.
- Recovery does not silently revoke active devices.

### Legacy migration

- Claim using valid legacy proof.
- Reject invalid proof.
- Reject already-owned quiz and cross-Space claim.
- Concurrent duplicate claim.
- Transaction rollback/forward-repair behavior.
- Existing per-quiz recovery remains functional.

### Synchronization and local import

- Quiz created on one device is visible on another.
- Quiz edits propagate through server state.
- Participant submissions/results are visible on both.
- Answer keys remain creator-only.
- Stale edits do not silently overwrite newer data.
- Duplicate local imports are idempotent.
- Invalid local records are rejected.
- Personal attempt history remains separate from creator participant records.

### End-to-end scenario

1. Create a Creator Space on an Android phone.
2. Create a quiz and verify it is owned by that Space.
3. Open FriendCheck on desktop and request pairing.
4. Scan on the phone, inspect desktop details, and approve.
5. Verify both devices remain active and see the same creator dashboard.
6. Edit the quiz on desktop and verify the phone sees the server-authoritative update.
7. Submit a participant attempt and verify creator results are visible on both devices.
8. Revoke the desktop from the phone and verify the desktop loses access.
9. Pair another desktop.
10. Recover the Space on a new browser using the recovery key.
11. Verify quiz and result data remain intact and unrelated Spaces remain isolated.
12. Verify an unclaimed legacy quiz still uses its existing recovery path.

## 17. Rollout, compatibility, and rollback

- Develop and test on Development only.
- Use additive migrations and preserve old authentication paths during transition.
- Test migrations against synthetic copies of the current schema and representative data.
- Never run a Development migration against production D1.
- Do not deploy or provision production resources without explicit user approval.
- Before any future production migration, require a verified encrypted backup and tested recovery procedure.
- Document whether each migration can be rolled back or requires forward repair.
- Keep old recovery codes usable until a separate deprecation plan is approved.
- Do not delete old tables or columns in the same release that introduces the new identity model.
- Use a controlled feature gate if needed, with a fallback to legacy creator access while the new model is validated.
- Production release and legacy deprecation are separate user decisions.

## 18. Completion criteria

The project is not complete merely because QR pairing works. It is complete when:

- A user can create one accountless Creator Space.
- Multiple devices can be linked and remain simultaneously usable.
- Pairing requires explicit approval and resists replay, substitution, expiry, and concurrency races.
- Each device has its own revocable session.
- Recovery works after losing all linked devices.
- Creator-owned data is consistently accessible across linked devices.
- Cross-Space isolation is verified.
- Legacy quizzes can be explicitly claimed without accidental ownership merging.
- Existing per-quiz recovery remains compatible.
- Browser-local data is imported only with explicit consent and without mixing personal and creator records.
- Existing quiz and participant journeys continue to work.
- Security and migration tests pass.
- The implementation stays within the agreed free infrastructure.
- Production remains untouched until separately approved.

## 19. Agent responsibilities and escalation

ChatGPT is the primary implementation agent for this major project. It should inspect existing source and tests, follow this architecture, make ordinary technical decisions independently, implement in coherent phases, update documentation as decisions become verified, and provide exact test and commit evidence.

ChatGPT should stop and report only for a genuine blocker:

- Conflict with an approved product decision.
- Security or data-integrity issue requiring an architectural change.
- Unavoidable risk to existing user data or legacy access.
- Capability that cannot be delivered within the Free-tier constraint.
- Need for paid infrastructure, an external identity provider, email/SMS, or payment integration.
- Irreversible production-impacting operation.
- Product decision that cannot safely be inferred from this specification.

Routine technical choices—table names, endpoint names, component boundaries, validation details, and test organization—are delegated to ChatGPT when they preserve the stated invariants.

ChatGPT is the independent reviewer. It inspects ChatGPT's diffs and evidence, reports major defects with exact acceptance criteria, and avoids overlapping edits while ChatGPT owns a correction pass.

## 20. Corrective implementation baseline (2027-01-01)

The original Creator Space foundation is committed on Development at [`0e21b50`](https://github.com/devdas74/FriendCheck/commit/0e21b5007e1e8414884c6461839bbd54fec0f0a5). The documentation/ownership handoff is [`75ea3b0`](https://github.com/devdas74/FriendCheck/commit/75ea3b0b5d439115799698ea1d8ffd941d080f80). ChatGPT owns the remaining implementation on the existing `Development` branch.

### Implemented corrective phases

- **Phase 0 — documentation/ownership handoff:** complete. The plan, architecture, verification status and implementation ownership were reconciled.
- **Phase 1 — pairing integrity:** implemented in `migrations/0003_creator_space_pairing_integrity.sql` and service/routes/tests. Revocation invalidates outstanding approved pairings; approval and completion verify an active approving device/Space; pairing decisions are rate-limited.
- **Phase 2 — session lifecycle:** implemented in `creatorSpaceService.ts`, `functions/_middleware.ts`, shared types and `CreatorSpaceView.tsx`. Valid sessions roll forward to 30 days after activity, with D1 writes throttled to once per five minutes. Device state and active counts are derived from valid sessions. Middleware refreshes the HttpOnly cookie only when the server confirms the session is still active; refresh failure is non-fatal and revoked sessions are never reissued.
- **Phase 3 — camera QR scanning:** implemented in `QrScanner.tsx` and the pairing UI. The scanner uses the browser's native `BarcodeDetector`, prefers the rear camera, scans locally at a bounded rate, stops camera tracks on close/completion, and keeps manual entry as fallback. Scanning only fills the pairing payload; the existing inspect-and-explicit-approve step remains required. The same-origin camera permission is enabled only by the Permissions-Policy; the browser prompt is requested only after the user selects Scan.
- **Phase 4 — personal history and display name:** implemented with additive migration `0004_creator_space_personal_history.sql`, a separate `creator_personal_attempts` table, authenticated GET/POST API, server validation, deduplication, cursor pagination, and a local retry outbox; writes are limited to 25 attempts per request and reads use 100-row sequence-cursor pages. Personal history sync defaults OFF. Enabling it applies to all linked devices; new attempts then sync automatically. Existing local history requires preview and explicit import. The data never enters official participant submissions or creator leaderboards. The existing saved player/creator name is hydrated and synchronized as one shared display-name default; generated guest names are not promoted to the shared preference.
- **Phase 5 — import integrity:** implemented. Local preference imports use a unique ledger insert and revision-guarded preference update in one D1 batch; concurrent duplicates cannot both apply. Imported display names use the same nickname validation as normal preference updates, and stale/concurrent imports cannot overwrite newer values.
- **Legacy boundary:** unchanged intentionally. Creator Space revocation does not revoke independent legacy per-quiz credentials. Existing per-quiz recovery and explicit legacy claiming remain compatible.

### Current source head

The corrective source checkpoint is [`4f760e2`](https://github.com/devdas74/FriendCheck/commit/4f760e29baf9a41824fb0eef7b2b264ec6a8a7e3). It includes the Phase 2–5 changes above; later commits at this checkpoint are documentation-only. The Phase 1 implementation commit [`952383e`](https://github.com/devdas74/FriendCheck/commit/952383ea95223089586ec2306786c1acb0af800e) was verified by Backend Verification run [#53087208767](https://github.com/devdas74/FriendCheck/actions/runs/53087208767). That run passed the workflow checks and the reported test groups (40 runtime/unit, 12 security/integration, and 3 backup tests; zero failures), including synthetic local D1 export/restore.

**Important verification boundary:** run #53087208767 tested `952383e`, before Phases 2–5. It does not verify the source checkpoint `4f760e2`. Phase 2–5 code and new regression tests are committed but still require the existing Backend Verification workflow on the exact current head. The Android Chrome camera scan also needs a real-device check; native browser support and permission fallback cannot be fully proven by static review alone.

No production D1 migration for `0003` or `0004`, Creator Space production rollout, scheduled cleanup Worker deployment, or production data operation has been performed or approved.

## 21. Remaining acceptance gates

1. **Exact-head backend verification:** run the existing manual Backend Verification workflow on the current Development head after explicit user approval. It must cover TypeScript, production build, all migrations through `0004`, pairing/revocation races, rolling session/cookie behavior, personal-history validation/deduplication/cursor pagination/outbox, concurrent local imports, and synthetic backup/restore.
2. **Camera on Android Chrome:** verify camera permission, rear-camera selection, scan-to-inspect only, explicit approval, camera-track cleanup, permission denial, unsupported-browser fallback, and manual code fallback on a real device.
3. **Cross-device display name and history:** verify that a name changed on one linked device hydrates on the other; personal history remains absent while sync is OFF, then synchronizes after opt-in; existing local history requires explicit import; revocation and cross-Space isolation remain intact.
4. **Legacy compatibility:** verify revoking a Creator Space device does not silently mutate separate legacy per-quiz credentials and that the UI/docs state this boundary accurately.
5. **Frozen dependency install:** confirm `bun install --frozen-lockfile` on the exact final corrective commit and confirm `bun.lock` remains unchanged.
6. **Production readiness remains separate:** before any production rollout, require an independently verified encrypted backup, explicit approval for D1 migrations `0003` and `0004`, a reviewed migration/deployment order, and a tested rollback/forward-repair plan. Do not run these operations as part of Development verification.

Do not create a duplicate workflow. Use the existing Backend Verification workflow only. No production migration, deployment, Cloudflare provisioning, billing, DNS, or nameserver change is part of this queue.

## 22. Latest source correction checkpoint (2027-01-01)

The current Development source also addresses a cross-device quiz privacy edge case:

- Soft deletion increments `quizzes.revision` while setting the quiz private and closed.
- Recovery restoration increments the revision again while clearing `deleted_at` and preserving private/closed state.
- Dashboard visibility and closure toggles send `expectedRevision`; stale dashboards receive the normal `409 REVISION_CONFLICT` instead of silently overwriting newer state.
- `tests/d1-runtime.test.ts` asserts the revision advances once on delete and once on restore, a pre-delete editor cannot republish the restored quiz, and the quiz remains private and closed.

Creator Space's saved default quiz language is now passed through to the new-quiz editor and included in the create payload. This stores the selected locale as quiz metadata; it does not translate the application UI or creator-written question content. A Playwright regression journey has been added, but it has not yet been run in GitHub Actions.

The exact-head Backend and UI Verification workflows remain pending. The prior Phase 1 backend run does not verify these later changes. No production migration or deployment has been performed.

### Creator Space deletion remains deliberately unresolved

The current application has no self-service Creator Space closure/deletion or synced-personal-history erasure control. Disabling history sync stops future transfers but does not delete existing records. Section 4.7 already requires closure/deletion semantics to be defined separately. Do not implement destructive deletion until the user decides how owned quizzes, official participant submissions, linked devices, legacy recovery credentials, and personal history should be handled.


## 2027-01-02 — User-owned Drive synchronization and complete-Space recovery

- Google Drive stores only the current user's encrypted snapshot. The browser is a client that downloads/decrypts the user's own file and submits permitted records through the authenticated production API; it is not a server, host, or recovery service for other users.
- Production D1 remains the server-side authority for Creator Space data. No separate production-wide backup system or server-side Drive uploader is part of the approved architecture.
- A user can restore the encrypted snapshot into a newly created Creator Space if the original Space is lost. Preserve quiz IDs, share slugs, question IDs and submission IDs where available; collisions must use replacement identities, never overwrite another user's records.
- Restored quizzes remain private and closed. Private/local quizzes and attempts remain in browser storage and the user's Drive only; they are never submitted to production.
- Personal history is synchronized only while the effective newer opt-in preference is ON. Official participant submissions remain append-only and separate from personal history.
- Sync writes are authenticated, revision-checked, append-only where applicable, and protected by a device-bound D1 lease. Equal-revision/different-content and identity conflicts stop synchronization without guessing.
- See [GOOGLE_DRIVE_BACKUP.md](GOOGLE_DRIVE_BACKUP.md) for the full data flow, retention, concurrency and verification requirements.
