# FriendCheck — Product Specification

**Status:** Active product specification. Backend Verification #42 passed on Development SHA `125677d1fbcabfbf0c5cebfdbf987ce9d54d3137`. UI Verification #30 failed on that SHA due to three Playwright test expectation/locator issues involving intentionally gated support and Creator Space UI. Test-only corrections are committed on Development at `01fd9bd82609351cf0e19fcc587a70b1f8c2c14d`; exact-head UI verification is pending. Production rollout remains separately gated. See docs/PROJECT_STATUS.md and docs/VERIFICATION.md.  
**Repository:** `devdas74/FriendCheck`  
**Working branch:** `Development`

This document records the current product decisions. It is the source of truth for product behaviour. Technical implementation choices are delegated to ChatGPT within the approved architecture unless they affect security, privacy, cost, or an agreed user experience.

## 1. Product vision

FriendCheck is a mobile-first social quiz website. A person creates a quiz about themselves, shares a link with friends, and sees how well those friends know them. Friends can participate without creating accounts. Results and challenge links encourage participants to share and create their own quizzes.

The product should feel quick, personal, fun, and trustworthy. It must work in modern mobile and desktop browsers, including Android and iPhone. A responsive website/PWA is preferred over a native app for the initial release.

Initial audience: India. English is the initial language; the product should be designed so Hindi and other languages can be added without rebuilding the experience.

## 2. Core user journeys

### 2.1 Creator journey

1. Open FriendCheck and choose to create a quiz.
2. Choose ready-made questions, write custom questions, or mix both.
3. Set the quiz title and a personalised welcome message.
4. Preview the quiz and publish it.
5. Receive a shareable quiz link and a private creator recovery code.
6. Share the link with friends.
7. Return to a private creator dashboard to view participants, leaderboard, and individual answers.
8. Optionally close the quiz to new submissions.

Creators should not need an account for the MVP.

### 2.2 Participant journey

1. Open a shared quiz link.
2. See a personalised welcome page, for example, “How well do you know Rahul?”
3. Tap Start Quiz and answer the questions.
4. Optionally enter a nickname. If skipped, use an automatically generated guest name.
5. Submit once.
6. Immediately see their score and the correct answers.
7. Share a score card that links back to the same quiz and invites others to beat their score or take the quiz.
8. See a clear invitation to create their own quiz.

Participants should not need to register or provide an email address.

## 3. MVP requirements

### Quiz creation

- Support ready-made questions and custom questions.
- Allow creators to mix ready-made and custom questions in one quiz.
- Default quiz length: 5 questions.
- Maximum quiz length at launch: 10 questions.
- Each question must have a clear correct answer and a defined set of choices appropriate to the question type.
- Provide a preview before publishing.
- Keep the creation flow usable on a phone.

### Publishing and availability

- Every published quiz receives a hard-to-guess shareable link.
- Quizzes do not expire automatically. Links remain active indefinitely by default.
- Creators can manually close a quiz.
- A closed quiz remains viewable, but new submissions are rejected with a clear explanation.
- Do not silently delete a quiz or its results when it is closed.
- When a creator deletes a quiz, hide it immediately, close submissions, and revoke creator sessions.
- Keep deleted quiz data recoverable with the original recovery code for 30 days. After the window, permanently delete the quiz and linked participant records from the live database.

### Editing and fairness

- Creators may edit presentation details such as the title and welcome text after publishing.
- Once the first participant has submitted, questions and answer keys are locked. This protects fairness and prevents retroactive score changes.
- Before the first submission, creators may edit questions and answers.
- Clearly explain the lock to creators before they publish.

### Participant identity and attempts

- Nickname is optional.
- If no nickname is supplied, generate a friendly guest name.
- Enforce reasonable nickname length limits and basic abuse filtering.
- The intended rule is one submission per participant per quiz.
- Use a persistent browser-side identity or equivalent mechanism and enforce duplicate checks on the trusted side.
- Be honest about the limitation: without accounts or stronger identity verification, a person can bypass a browser-level restriction by clearing site data or using another device/browser. Do not claim guaranteed person-level prevention.
- Do not require a participant account.

### Results

- After submission, show the participant their score and correct answers immediately.
- Do not expose correct answer keys to participants before submission.
- Creator dashboard is private and must show:
  - Participant list.
  - Leaderboard.
  - Individual answer review.
- Public quiz pages must never expose creator-only dashboard data or private answer keys.

### Sharing and growth loop

- Generate a shareable score card after a participant completes a quiz.
- Score card should link to the same quiz.
- Example challenge: “I scored 8/10 on Rahul’s quiz. Think you know Rahul better?”
- Provide a clear route for participants to create their own quiz.
- Sharing must be optional and must not block access to results.

## 4. Creator access and recovery

- Creators can manage quizzes without registering an account.
- On quiz creation, generate a high-entropy private recovery code.
- Show the code once and clearly tell the creator to save it. Do not expose it in the public quiz URL.
- Treat the code as a bearer credential: anyone possessing it may gain creator access.
- Never log or expose the plaintext code in analytics, error messages, URLs, or public client data.
- Store only a secure hash of the code on the trusted side.
- Require secure verification before showing the creator dashboard or allowing edits/closure.
- The same original code may restore a deleted quiz during its 30-day recovery window. Restored quizzes must be private and closed until the creator explicitly reopens them.
- Recovery/reset behaviour is not yet settled. Do not invent an insecure reset path or promise email recovery.
- Email recovery is a possible later enhancement, not an MVP commitment. It would require a secure recovery process and a suitable email delivery provider.

## 5. Privacy, safety, and abuse prevention

Collect the minimum data needed to operate the quiz. Do not require real names, phone numbers, or email addresses from participants.

A private quiz is intentionally accessible to people who possess its share link. Those link-holders may see the participant names and scores/leaderboard made available by that quiz. They must not receive individual answer-review data, creator-only notes, or answer keys through public endpoints. The privacy notice and private-quiz UI must explain this link-holder visibility clearly.

The implementation must:

- Keep answer keys and creator credentials private.
- Validate submissions and calculate scores in a trusted environment; do not trust client-calculated scores.
- Prevent unauthorised access to creator dashboards and participant details.
- Apply server-side validation and reasonable request limits to quiz creation and submissions.
- Apply server-side abuse filtering to participant nicknames and creator-generated quiz titles, descriptions, prompts, options, and notes. Filtering should be proportionate and avoid blocking ordinary language.
- Avoid exposing internal identifiers or security credentials in public pages.
- Provide a way to close a quiz.
- Include a concise privacy notice explaining what is collected, why, and how long it is retained.
- Consider data deletion and creator deletion requests before public launch.
- Avoid collecting analytics that identify participants unless there is a clear need and appropriate disclosure.

The product is social and user-generated. Plan for spam, abusive quiz titles/questions, malicious links, automated submissions, and attempts to enumerate quiz IDs. Use proportionate protections without making the normal participant journey cumbersome.

## 6. Monetization — staged strategy; implementation not active

FriendCheck's long-term monetization strategy is documented in [docs/MONETIZATION_PLAN.md](docs/MONETIZATION_PLAN.md). The direction is to keep the core quiz experience usable without payment, investigate website advertising (AdSense subject to each property's eligibility and approval), and only consider Premium creator features or sponsored quizzes after demand and readiness are demonstrated.

Ads must never interrupt quizzes, obscure questions/answers/results, or require interaction to use core features. Monetization must preserve privacy, performance, accessibility, and the current Free-first operating constraints.

Premium themes, specialised question packs, and additional customization remain hypotheses. ₹29, ₹49, and ₹99 are unvalidated price-test ideas, not approved prices. Do not implement payment processing, subscriptions, billing, ad integrations, or paid feature gates without the separate review and approval described in the monetization plan.

## 7. Explicit non-goals for the MVP

- Native Android or iOS applications.
- Mandatory participant accounts.
- Mandatory creator registration.
- Guaranteed identity-level prevention of repeat attempts.
- Automatic quiz expiry.
- Paid subscriptions or payment integration.
- Email-based account recovery.
- Complex social network, public profile, or follower system.
- Claims that the product will go viral or generate a particular amount of revenue.

## 8. Product success signals

Measure whether the core loop works before expanding features:

- Visitors who start quiz creation.
- Quiz creation completion rate.
- Published quizzes that receive at least one participant.
- Average participants per quiz.
- Participant completion rate.
- Score-card share actions.
- Participants who go on to create a quiz.
- Creator return visits to view results.

Use privacy-conscious aggregate metrics. Do not make success depend on collecting unnecessary personal data.

## 9. Open decisions

These must be resolved through product/technical investigation rather than silently assumed:

- Whether to add stronger identity or reporting-based abuse moderation beyond the MVP's baseline server-side language filter.
- Exact backup retention and erasure schedule, which must be confirmed from hosting configuration before making stronger deletion claims.
- Whether full Hindi interface/question-bank localization launches with English or follows after initial validation; the current Creator Space language preference only sets new-quiz locale metadata.
- Creator Space closure/deletion and personal-history erasure semantics, including effects on owned quizzes, official participant submissions, legacy per-quiz recovery credentials, linked devices, and already-synced personal history. Do not implement destructive Space deletion or history erasure until these semantics are approved.
- Which ready-made question packs are included at launch and how their content is reviewed/licensed.
- Whether any future monetization feature has enough demand to justify implementation.
- Final hosting, database, authentication, and email choices.

## 10. Agreed deletion policy

- Recovery period: 30 days from the server-recorded `deleted_at` timestamp.
- Deletion immediately hides the quiz, closes submissions, and revokes creator sessions.
- Restoration requires the quiz link or ID, the original recovery code, and existing rate-limit/lockout protections.
- Restored quizzes return as private and closed; the creator must explicitly reopen or list them.
- After expiry, restoration is rejected even if the physical cleanup task has not yet run. The cleanup worker permanently removes expired quiz rows in bounded batches; foreign-key cascades remove associated questions, sessions, attempts, and answers.
- Cleanup runs at startup, every five minutes while an instance is active, and on the first request after an idle interval. If the service is idle or scaled to zero, physical purge may wait until the next request; the recovery cutoff remains enforced independently.

## 11. Decision discipline

The agreed user experience and product rules in this document should not be changed without explaining the impact and asking for approval. Ordinary technical choices may be made by the implementation agent when they meet the requirements and guardrails in `AI_INSTRUCTIONS.md`.

## 12. Accountless Creator Space and multi-device access

**Status:** Approved product direction; initial implementation is committed on Development. Corrective work and independent verification remain in progress. It is not yet a production release.

### Creator Space

FriendCheck will introduce a unified, accountless Creator Space as the ownership boundary for creator-owned data. A Creator Space does not require email, phone number, password, or conventional registration.

A Creator Space can have multiple linked devices active at the same time. Each device has its own independently revocable session. Creator-owned data is synchronized through the FriendCheck server, with D1 as the authoritative source.

### Device linking

- An already-authorized device can approve a new device.
- The new device displays a temporary QR code and a short confirmation code.
- Scanning the QR code does not grant access; the existing device must display the requesting device and the user must explicitly approve it.
- Pairing credentials are temporary, one-time, and distinct from the recovery key.
- A manual short-code fallback should be supported.
- Users can inspect linked devices, rename them, revoke one device, or revoke all other devices.
- Revocation must immediately be enforced by the server for protected requests.

### Recovery

A separate high-entropy recovery key is the fallback if all linked devices are lost.

- Show the key once when created and again only after deliberate rotation.
- Store only a secure verifier.
- Never include it in a QR code, URL, or log.
- Rotation invalidates the old key.
- Recovery on a new device must not silently revoke other active devices.
- If all devices and the recovery key are lost, there is no email/phone recovery backdoor.

### Existing quizzes and data

- Existing per-quiz recovery codes remain valid during migration.
- Existing quizzes are not automatically merged because they share a browser cookie or creator session.
- Users explicitly select and prove ownership of each legacy quiz before attaching it to a Creator Space.
- A quiz can belong to at most one Creator Space.
- Personal participant attempt history remains separate from creator-side participant submissions and dashboards. It is not automatically synchronized: the default is local-only until the user explicitly opts in to Creator Space personal-history sync. Existing local history import always requires preview and explicit consent.
- Browser-local data import must be explicit, validated server-side, deduplicated, idempotent, and must not overwrite newer server data.

### Synchronized data

Creator Space synchronization includes quizzes, questions, creator-only answer keys, quiz settings, participant submissions, answer records, scores, leaderboards, statistics, and Creator Space preferences. Answer keys remain private to authorized creators.

D1 is the source of truth. Stale edits must not silently overwrite newer server state. The implementation must define conflict handling and preserve existing question-locking and participant fairness rules.

### Personal history and saved display name

- Personal attempt history is private to the Creator Space owner and remains distinct from official participant submissions. Synchronization is opt-in and defaults to OFF because local browser history may contain attempts from multiple people.
- When enabled, only the user's personal-history records from linked devices synchronize. Existing local records are imported only after preview and explicit consent; imports are validated, deduplicated, and never treated as authoritative quiz submissions.
- The existing saved player/creator display-name preference is synchronized as a shared default across linked devices. Do not split it into separate participant and creator names without a separate product decision.

### Default quiz language

Creator Space stores a default quiz-language preference (`en` or `hi`) and new quizzes inherit that value as their locale metadata. This preference does not translate the application interface or automatically translate creator-written questions; the current interface and ready-made question content remain English. A full Hindi localization remains a separate product/release decision.

### Future entitlements

Future Premium entitlements, if introduced, will belong to the Creator Space rather than an individual device or quiz. Payment processing, subscriptions, pricing, and billing are explicitly outside the current Creator Space project.

### Product boundaries

The implementation must use the existing Cloudflare Free architecture and must not introduce paid identity, database, email/SMS, or synchronization services. Creator Space device revocation applies to Creator Space device sessions; separate legacy per-quiz credentials remain a compatibility path until a separately approved deprecation/revocation policy exists. Production deployment and production database migrations require separate explicit approval.

The complete architecture, security requirements, migration plan, implementation sequence, and acceptance tests are in [docs/ACCOUNTLESS_CREATOR_SPACE.md](docs/ACCOUNTLESS_CREATOR_SPACE.md).

### Optional Google Drive backup and bidirectional sync

- Creator Space owners may optionally connect Google Drive and store their own encrypted backup. Google authorization is not mandatory for creating or using FriendCheck.
- Use a visible FriendCheck backup folder and the narrow Google Drive drive.file permission. Do not request broad access to the user's Drive.
- Encrypt the snapshot on the user's device with a separate, locally generated backup recovery code using HKDF-SHA-256 and AES-256-GCM. This code is independent of the Creator Space recovery key and is never sent to Google Drive or FriendCheck.
- The browser checks production state when the Creator Space view opens. Full Drive reconciliation is user-triggered and requires Drive authorization plus the backup recovery code. No background sync is promised while the browser is closed.
- Production D1 remains the server-side authority. The browser is only the user's client; it is not a server, host, recovery server, or service for other users.
- Reconcile each quiz by its server-issued revision and preferences by the Space revision. Quiz lock state is monotonic safety metadata: a lock on either side is retained and never silently cleared. Merge missing official participant submissions and opted-in personal-history records by stable ID. Higher valid revisions win; append-only records are never overwritten. Equal-revision/different-content and identity conflicts stop sync without guessing.
- Include private/local quizzes, local attempts and saved player name in the encrypted Drive snapshot, but keep them exclusively in local browser storage and the user's Drive. Never send private/local data to production.
- Include synchronized personal history only when the effective newer preference has Sync personal history ON. Turning it OFF stops future transfer; it does not silently erase existing server-side history.
- Propagate minimal deletion tombstones so an older backup cannot resurrect a deleted quiz. Tombstones contain no quiz content and remain after acknowledgement. Quiz content and participant rows continue to follow the existing 30-day recovery/purge policy.
- If the original Creator Space is lost, the user can create a new Space and restore into it. Preserve original quiz/share identities where available; generate replacement identities on collisions rather than overwrite other records. Restored quizzes remain private and closed.
- The initial backup action creates a first Drive file only. Updating an existing file requires bidirectional sync; a device-local snapshot must not blindly replace a newer Drive file.
- Do not implement a separate production-wide backup service, R2 backup store, server-side Drive uploader, or OAuth refresh-token storage.
- **Status:** implementation added to Development; Backend Verification, UI Verification and real Google OAuth/Drive round-trip verification are pending. See [GOOGLE_DRIVE_BACKUP.md](docs/GOOGLE_DRIVE_BACKUP.md).

### Future optional Google recovery for entitlements

- A Google account may be investigated as a second optional recovery route for a future accountless Premium entitlement, alongside the approved QR-transfer and recovery-key paths.
- Google identity must be verified independently and linked to a server-authoritative entitlement. A Drive backup file or Google authorization alone must never grant paid access.
- This is a future extension, not part of the Google Drive backup implementation. No payment provider, subscriptions, billing, or Premium entitlement implementation is authorized by this decision.

## 13. Creator Space closure and personal-data erasure — open decision

The current application has no self-service action to close/delete a Creator Space or erase already-synchronized personal attempt history. Turning history synchronization OFF only stops future transfers. Before implementing deletion, define whether owned quizzes and their official participant submissions are retained, transferred, or deleted; what happens to legacy per-quiz recovery credentials; how other linked devices are revoked; and how personal-history records are erased. Until the user approves these semantics, do not add a destructive deletion endpoint or imply that disabling synchronization erases existing data.

## 14. Internal support administration

- The public Help & Support experience remains the user-facing report submission surface.
- A dedicated administrator inbox inside FriendCheck at `/admin/reports` is an approved product/operations direction.
- The inbox should reuse the existing support report data model and protected admin APIs rather than creating a separate site, service, or database.
- Administrators need to inspect report reference, category, description, submission date, and optional contact email; change status among New, Investigating, Resolved, and Closed; and permanently delete a report.
- Administrator authorization is enforced server-side through the site-wide `ADMIN_ACCESS_KEY` and signed admin session. The old `SUPPORT_ADMIN_KEY` bearer path is legacy compatibility only and is pending removal; it is not required for current administrator access. Never expose either credential in frontend code, browser storage, or URLs.
- **Status:** approved direction; Development implementation pending. This does not approve production migrations or deployment.

## 15. Private administrator control centre

FriendCheck will provide a private in-product administrator area at `/admin`. It is an operational and testing workspace, not merely a support inbox.

- The initial administrator can manage support reports, inspect safe operational status/diagnostics, and privately test explicitly permitted features that remain unavailable to public visitors.
- The support inbox lives at `/admin/reports` as one module and reuses the existing support-report storage/API model.
- Administrator-only feature testing must be authorized server-side and scoped to the authenticated administrator. It must not switch global feature flags or make unfinished features available to ordinary visitors.
- `ADMIN_ACCESS_KEY` is the single required site-wide administrator credential for all administrator modules, including support reports. It remains server-side and is exchanged for a signed session; no separate support key is required. Legacy `SUPPORT_ADMIN_KEY` bearer compatibility is transitional and must be removed after its callers are confirmed migrated. Never expose credentials in frontend bundles, URLs, persistent browser storage, logs, or analytics.
- Administrator access does not grant blanket access to private user data, Creator Space ownership, recovery credentials, encrypted backups, or user impersonation.
- Validation, ownership isolation, rate limits, privacy controls, CSRF/origin checks, and other security invariants remain enforced. Admin mode cannot bypass schema readiness, production migration/deployment gates, or destructive-data safeguards.
- Initial access is for one primary administrator. Delegated administrator accounts and role management are deferred.
- The public navigation must not contain an Admin tab. The entry is a visually hidden, keyboard-focus-revealed link in the footer; after authentication, the administrator sees a normal footer link back to the control centre. This is a discovery aid, not a security boundary.
- **Status:** Initial administrator authentication, control-centre UI, support reports module, and Creator Space/Google Drive testing entry are implemented on Development. Exact-head verification and environment secret configuration remain pending. Production configuration and rollout are separate approval gates.
