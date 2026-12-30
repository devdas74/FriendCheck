# FriendCheck — Implementation Plan

**Status:** Initial execution plan  
**Product authority:** `PRODUCT_SPEC.md`  
**AI implementation guardrails:** `AI_INSTRUCTIONS.md`  
**Working branch:** `Development`

## Current maintenance and release model

- `Development` is the single branch used for development, testing, and release preparation.
- All routine source changes are made directly on `Development`; do not introduce feature branches or pull-request handoffs for this workflow.
- GitHub is the source of truth. Manual GitHub Actions workflows verify the backend and browser journeys but never deploy.
- Google AI Studio is used only when the user imports/refreshes the current `Development` source, previews it, and deliberately publishes it.
- A GitHub commit does not update the published website. Importing into AI Studio and publishing are separate, user-controlled steps.
- Gemini/AI Studio is not used for routine maintenance, security fixes, or regular improvements.
- Keep backup branches unchanged during normal development.

## Release-candidate completion work

The following release gaps were identified in the December 30, 2026 source audit. The source implementation is committed on `Development`; do not treat these items as verified until the manual backend and UI workflows pass.

1. **30-day deletion and recovery:** immediate hide/close/session revocation; original recovery code required for restoration within 30 days; restored quizzes private and closed; bounded permanent purge after expiry.
2. **Creator preview:** preview the complete draft and answer key privately before the explicit publish request; no quiz row or recovery code before confirmation.
3. **Abuse filtering:** server-side baseline text filtering for participant nicknames and creator-provided quiz titles, descriptions, prompts, options, and notes. This is not comprehensive moderation.
4. **Privacy and retention notice:** disclose quiz/participant data, cookies, local storage, IP-based temporary rate-limit records, 30-day recovery and backup-retention limitations.
5. **Verification:** extend existing manual backend and UI workflows; no deployment or publishing.

This plan defines delivery stages and acceptance criteria, not a mandatory technology stack. Google AI Studio should inspect the project and choose an appropriate architecture. Do not build every stage in one unreviewed jump.

## Stage 0 — Repository and platform feasibility

### Work
- Inspect the repository and confirm the active branch is `Development`.
- Confirm Google AI Studio can import the existing FriendCheck repository and maintain two-way GitHub sync.
- Explain the proposed architecture and why it fits the product.
- Identify required Google Cloud/Firebase projects, services, permissions, billing setup, quotas, and deployment path.
- Test the simplest working preview and deployment path before building product features.
- Identify any feature that cannot be supported reliably in AI Studio preview or the intended hosting environment.

### Acceptance criteria
- No duplicate repository or unnecessary clone is created.
- No secrets or credentials are committed.
- A minimal app can run in preview and be deployed using the proposed route, or any blocker is documented.
- The architecture, service choices, expected costs/free-tier constraints, and security model are documented.
- Any required billing activation or potentially chargeable service is clearly identified before it is enabled.

**Checkpoint:** Stop and report if the architecture requires a paid commitment, a new account, or a material privacy/security trade-off.

## Stage 1 — Product foundation and visual design

### Work
- Build a polished, responsive, mobile-first foundation.
- Establish accessible typography, spacing, colour, buttons, forms, loading states, and error states.
- Design the home page and quiz creation entry point.
- Design participant welcome, question, result, creator access, and dashboard states before wiring all backend behaviour.
- Ensure layouts work on narrow Android screens, iPhone-sized screens, and desktop.

### Acceptance criteria
- Navigation and primary actions are understandable without instructions.
- Keyboard and screen-reader basics are respected.
- Touch targets and text remain usable on mobile.
- No dead buttons or fake functionality are presented as complete.
- Visual design is consistent across the product.

## Stage 2 — Quiz creation and preview

### Work
- Implement ready-made questions, custom questions, and mixed quizzes.
- Support 5 questions by default and up to 10.
- Validate required fields, choices, and correct answers.
- Provide an accurate creator preview.
- Implement editing rules before and after the first submission.

### Acceptance criteria
- A creator can create, edit, preview, and validate a quiz on a phone.
- Invalid or incomplete quizzes cannot be published.
- Once a submission exists, question and answer-key changes are rejected by trusted logic.
- Presentation details remain editable as specified.

## Stage 3 — Publishing and participant entry

### Work
- Publish quizzes with hard-to-guess share links.
- Implement the personalised welcome page and Start Quiz journey.
- Implement manual closure and closed-quiz messaging.
- Ensure quizzes do not expire automatically.

### Acceptance criteria
- A published quiz opens from a copied link in a separate browser session/device.
- Welcome content is correct and mobile-friendly.
- Closed quizzes reject new submissions but remain viewable.
- No automatic expiry is introduced.

## Stage 4 — Participant submissions and scoring

### Work
- Implement optional nickname and generated guest identity.
- Implement the one-submission-per-browser/identity best-effort rule.
- Validate submissions and calculate scores in trusted code.
- Keep correct answer keys private until the submission has been accepted.
- Return score and correct answers immediately after submission.

### Acceptance criteria
- Participants can complete a quiz without registering.
- Empty nickname produces a generated guest name.
- Repeated submission from the same persistent browser identity is rejected.
- The UI does not claim that repeat attempts are impossible across devices or cleared browser data.
- Tampering with client data cannot change the authoritative score or reveal answer keys before submission.
- Invalid, duplicate, or late submissions receive clear responses.

## Stage 5 — Creator access and dashboard

### Work
- Generate and display a high-entropy creator recovery code once.
- Securely store only a hash and verify the code on the trusted side.
- Protect creator-only routes and data.
- Implement participant list, leaderboard, and individual answer inspection.
- Implement creator quiz closure.

### Acceptance criteria
- Creator code is never placed in a URL, public response, client log, analytics event, or repository.
- A creator can access the correct dashboard from another device using the recovery mechanism.
- A visitor without valid creator authorization cannot access participant details or manage the quiz.
- Recovery/reset limitations are clearly documented; no insecure reset shortcut is added.

## Stage 6 — Sharing and growth loop

### Work
- Generate shareable score cards with score, quiz identity, and a link to the original quiz.
- Add an invitation to challenge friends.
- Add a participant-to-creator call to action.

### Acceptance criteria
- Score card links return to the correct quiz.
- Sharing is optional and does not block results.
- The card renders legibly on common mobile screen sizes.
- Share text does not misrepresent scores or quiz ownership.

## Stage 7 — Security, privacy, and abuse review

### Work
- Review access controls, database rules, backend authorization, validation, and data exposure.
- Test quiz ID guessing/enumeration resistance and creator credential handling.
- Add proportionate rate limits and abuse protections.
- Review nickname, title, and question content handling.
- Document data collected, retention, deletion, and privacy notice.
- Check dependency and deployment configuration for exposed secrets.

### Acceptance criteria
- Public users cannot read creator-only data or private answer keys.
- Creator authorization is checked for every privileged operation, not only by hiding UI.
- Scores are calculated in trusted logic.
- Inputs are validated on the trusted side.
- No secrets are committed.
- Privacy and deletion behaviour are documented before public launch.
- Security limitations are stated honestly.

## Stage 8 — Quality assurance and controlled launch

### Work
- Test complete creator and participant journeys on Android, iPhone-sized viewports, and desktop browsers.
- Test fresh sessions, multiple participants, duplicate attempts, closed quizzes, and creator access from another browser.
- Test slow networks, failed requests, refreshes, and recoverable errors.
- Verify deployed behaviour, not only AI Studio preview.
- Review current service quotas, billing status, and expected operating costs.
- Fix release-blocking defects and document known limitations.

### Acceptance criteria
- End-to-end core journeys pass in the deployed app.
- No critical security or data-loss issue remains open.
- Core flows work on mobile.
- Deployment and rollback/recovery steps are documented.
- Any paid service or billing requirement is explicitly understood before public promotion.

## Stage 9 — Validate demand before expanding

### Work
- Run a small, controlled launch and observe actual usage.
- Measure quiz creation, sharing, participant completion, repeat visits, and participant-to-creator conversion using privacy-conscious aggregate metrics.
- Collect feedback and identify friction.
- Decide whether question packs, premium themes, or customization are worth building.

### Acceptance criteria
- Product decisions are based on observed behaviour, not assumed virality.
- Do not add payments until there is evidence of demand and a clear, transparent offer.
- Record what was learned and what should change before expanding.

## Working method

For each stage:
1. Inspect the existing implementation and relevant project instructions before editing.
2. State the intended changes and any important decisions.
3. Implement one coherent stage at a time.
4. Run relevant tests and inspect the actual result.
5. Report files changed, tests run, outcomes, and known limitations.
6. Update documentation when implementation decisions or behaviour change.
7. Do not mark a stage complete based only on code generation; verify it.

If a stage reveals that the agreed product requirements conflict with technical constraints, stop and explain the trade-off instead of silently changing the product.
