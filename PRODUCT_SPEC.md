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
5. Save the quiz under the creator's accountless Creator Space and receive a shareable quiz link.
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
- A deleted quiz may be restored within 30 days only by an active device session belonging to its owning Creator Space. There is no quiz recovery code or independent bearer credential. After the window, permanently delete the quiz and linked participant records from the live database.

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

## 4. Creator access and device continuity

- Creators access their data through an accountless Creator Space; no email, phone number, password, or conventional account is required.
- The first device establishes the Creator Space. Additional devices can join only by scanning a temporary QR challenge and receiving explicit approval from an already-authorized device.
- Every linked device receives an independent, revocable session.
- QR pairing is the only supported way to regain access from a new device. There is no recovery key, quiz recovery code, Google identity recovery, support backdoor, or universal credential.
- If every authorized device is lost, the creator permanently loses access to that Creator Space and its data. Explain this clearly before the user relies on FriendCheck.
- Never expose device-session credentials, pairing secrets, or private creator data in public responses, URLs, logs, analytics, or client-visible unauthenticated APIs.
- Legacy quiz recovery codes are transitional compatibility only and are to be retired through the approved migration plan. Do not issue new per-quiz recovery codes.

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

## 6. Monetization — quiz-specific purchases

FriendCheck will not use monthly user subscriptions or a user-level Premium account.

The approved product direction is to sell individual services or capabilities attached to a specific quiz. Examples include a special visual theme, a larger question allowance, special UI/animation elements, or a time-limited capability. The purchased entitlement is stored against the quiz ID, not a user account, device, or collection of licence keys.

Users do not receive or manage activation keys. Multiple purchases for one quiz are stored as separate server-side entitlements and presented as enabled features in the quiz editor.

For a paid service:

1. Save the quiz draft on the server before checkout.
2. Create a unique payment order associated with the quiz and selected service.
3. Verify payment through a trusted server-side provider confirmation (signed webhook and/or authenticated status verification). A client redirect or success screen alone is not proof.
4. Record the verified transaction idempotently and attach the entitlement to the quiz.
5. Automatically publish the quiz when all required publication checks and payment confirmation succeed.
6. If confirmation is delayed or ambiguous, preserve the draft and pending order, reconcile status, and do not request another payment while the first order is unresolved.

A payment transaction and entitlement record must survive independently of the browser session. Duplicate callbacks must not duplicate entitlements or charges. A lost-device event does not transfer quiz ownership or entitlement to a different Creator Space.

**Status:** Product direction approved. No payment provider has been selected; no checkout, payment integration, billing, or paid feature gate is approved for implementation yet. Provider fees, India payment support, webhook reliability, refund/dispute handling, and compatibility with the Cloudflare Free/no-card constraint require a separate review and approval.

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

## 10. Quiz deletion and restoration

- Deleting a quiz hides it immediately, closes submissions, and records a server-side deletion tombstone.
- A creator may restore a deleted quiz within the existing 30-day retention window only while authenticated through an active device session belonging to the owning Creator Space.
- Restored quizzes return private and closed; the creator must explicitly reopen or republish them.
- After 30 days, restoration is rejected and bounded cleanup permanently removes the quiz and linked participant records according to the existing retention policy.
- No quiz recovery code or independent bearer credential may authorize restoration.
- Deletion tombstones synchronize to every linked device so an older offline copy cannot silently resurrect a deleted quiz.

## 11. Decision discipline

The agreed user experience and product rules in this document should not be changed without explaining the impact and asking for approval. Ordinary technical choices may be made by the implementation agent when they meet the requirements and guardrails in `AI_INSTRUCTIONS.md`.

## 12. Accountless Creator Space, QR pairing, and bidirectional synchronization

**Status:** Approved product direction. Implementation and verification are in progress only when recorded in the current project status.

### Creator identity and devices

- Creator Space is the sole creator ownership boundary. It is accountless and does not require email, phone, password, Google identity, or a recovery code.
- Multiple devices may be linked simultaneously. Each device has an independent server-validated session and can be revoked separately.
- A new device requests a short-lived, one-time QR pairing challenge. An already-authorized device scans it, inspects the requesting device, and explicitly approves or rejects it.
- Manual code-based pairing fallback is not supported. A short visual confirmation code may remain beside the QR solely to detect mismatched requests; it is not an authentication or recovery credential.
- If all authorized devices are lost, access to that Creator Space and its data is permanently lost. No alternative recovery route is provided.

### Pairing-triggered data synchronization

- Successful pairing automatically starts a bidirectional synchronization between the newly linked device, the existing device's local Creator Space data, and the server.
- The device that scans and the device that displays the QR have equal priority. Neither is inherently the source of truth.
- Missing records owned by the Creator Space are added to the side that lacks them.
- When the same record exists at different valid revisions, the higher revision updates the older copy.
- Independent append-only participant submissions are merged by stable record ID and never overwrite one another.
- Deletions propagate using durable tombstones; stale devices must not resurrect deleted quizzes.
- Concurrent edits to different fields may be merged when the merge is provably safe. Same-field or equal-revision/different-content conflicts must preserve both versions and require safe resolution; never silently discard a user's changes.
- Synchronization must be resumable, idempotent, bounded, integrity-checked, and considered complete only after both sides' resulting manifests agree.
- D1 remains the server-authoritative store for Creator Space ownership, published/private server-owned quizzes, answer keys, settings, official participant submissions and entitlements. Device-local drafts/records may be uploaded only after validation and explicit ownership association with that Space.
- Never import unrelated records merely because they exist in the same browser profile. Legacy quiz migration requires explicit selection and ownership proof/confirmation.

### Data included

- Creator-owned public and private quizzes, including questions, answer keys, quiz settings and presentation metadata.
- Official participant submissions, answer records, scores and associated creator dashboard data.
- Shared Creator Space preferences.
- Personal participant history remains a separate privacy domain and keeps the existing opt-in/default-OFF policy; it is not silently merged from a shared browser.
- Device-specific credentials and browser security state are never copied between devices.

### Google Drive and user backup

Google Drive OAuth, backup, restore, synchronization, and Google backup recovery codes are retired. FriendCheck does not offer user-managed external backup. The loss of every authorized device is an accepted unrecoverable-data risk.

### Monetization direction

Paid capabilities are purchased per quiz and attached to its server-side quiz ID. Users do not manage licence keys or monthly subscriptions. Payment integration remains a separately reviewed implementation decision.

### Administrator access

The private administrator session remains separate from Creator Space identity and does not grant blanket access to user data. A valid administrator session must be restored on public-page reload by server-side session validation; public feature gates remain unchanged.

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
