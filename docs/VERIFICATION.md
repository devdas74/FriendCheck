# FriendCheck verification and release workflow

## Branch policy

- `Development` is the only branch used for development, testing, and release preparation.
- Do not create feature branches or pull requests for routine work.
- Keep existing backup branches unchanged.
- GitHub is the source of truth.

## Manual GitHub Actions checks

Both workflows use `workflow_dispatch` only. They do not run on every commit and do not deploy.

### Backend Verification

Workflow: `.github/workflows/backend-verification.yml`

It starts a temporary PostgreSQL 16 service inside the GitHub Actions job, creates the schema from `src/db/schema.ts`, runs the TypeScript check and frontend build, starts the application against that isolated database, and runs `npm test`.

The integration suite includes:

- Public answer-key secrecy and server-side scoring.
- Creator authorization and recovery lockout.
- Persistent rate-limit storage failures return 503 without calling the protected route.
- Invalid recovery slugs are rejected before persistent limiter records are created.
- Same-origin rejection for missing and foreign origins.
- Concurrent first submission versus question editing.
- Dashboard aggregates and participant pagination with 101 submissions.
- Safe handling of malformed input and unknown API routes.
- Deleted quiz restoration with valid and invalid recovery codes.
- Expired quiz restoration rejection and permanent deletion of quiz/question/session/attempt records.
- Server-side abuse filtering for quiz text and participant nicknames, including acceptance of ordinary wording.

The temporary database is not the Google Cloud development database. Test data is discarded with the job.

### UI Verification

Workflow: `.github/workflows/ui-verification.yml`

It starts its own temporary PostgreSQL 16 service and runs Playwright in desktop Chromium and a Pixel 7 mobile Chromium profile.

The browser journey covers:

- Home and create navigation.
- Quiz creation, private pre-publish preview, and recovery-code display only after explicit publish confirmation.
- Preview answer-key visibility for the creator without creating a quiz or recovery code.
- Keyboard activation of the publish action.
- Participant quiz start and submission.
- Creator dashboard and leaderboard.
- Participant answer review.
- Presentation-only editing after the first submission.
- Creator sign-out and recovery-code re-entry.
- Delete confirmation, 30-day restore action, and restored quiz returning private and closed.
- Footer privacy and data-retention disclosure.
- WhatsApp sharing link.
- Horizontal overflow, page errors, application console errors, and failed API requests.

The journey captures eight named full-page visual checkpoints per browser profile: home (light and dark), creator preview (light), score card (light and dark), creator dashboard (dark), delete confirmation (dark), and restored quiz (light). Desktop and Pixel 7 mobile profiles therefore produce 16 screenshots per successful run. Screenshots, the Playwright HTML report, and failure diagnostics are uploaded together as one GitHub Actions artifact on both successful and failed runs, with three-day retention.

Theme consistency checks:

- Theme-dependent component colours must use semantic CSS variables defined in `src/index.css`; do not add fixed Tailwind colour utilities or arbitrary hex colours to UI component classes.
- The semantic tokens cover muted surfaces, image placeholders, hover surfaces/borders, placeholder text, and success accents in addition to the primary palette.
- The dark-mode CSS should only switch token values; it must not need selector-based overrides targeting individual hardcoded Tailwind classes.
- The Playwright journey scans rendered UI classes at home, creator preview, score card, creator dashboard, and restored-quiz checkpoints for fixed colour utilities. Keep this check when adding new UI.
- Score-card sharing actions are checked in both light and dark themes using their rendered foreground/background colours; each text contrast ratio must meet WCAG AA (4.5:1). WhatsApp uses a dedicated green semantic token pair, while Copy Challenge uses a distinct secondary-action surface and foreground token pair.

## Schema update note

The release adds the `quizzes_deleted_at_idx` index to the Drizzle schema; it does not add or rename columns. The temporary PostgreSQL workflows apply the schema with `npx drizzle-kit push --force --config=src/db/drizzle.config.ts`. Before using the new source against the Cloud SQL development database, review the Drizzle schema diff and apply the additive index there with the same config. This is a database schema operation, not a deployment.

## Retention verification notes

The backend test suite ages a deleted test quiz past 30 days, confirms the restore endpoint rejects it, invokes the bounded purge service, and verifies that the quiz and its linked child rows are removed. The UI journey verifies the creator-facing delete and restore path. The cleanup worker runs at startup, every five minutes while an instance is active, and on the first request after an idle interval. An idle or scale-to-zero platform can delay physical purge until the next request, but cannot extend the recovery window.

## Release procedure

1. Review the latest `Development` source.
2. Manually run **Backend Verification** and **UI Verification** from the GitHub Actions tab.
3. Inspect the logs and resolve any failures on `Development`.
4. Treat passing workflows as verification only, not deployment approval.
5. When the user chooses to release, manually import/refresh the latest `Development` source in Google AI Studio.
6. Preview the imported version and publish only after the user's explicit decision.

A GitHub commit or successful workflow does not update the deployed website. Google AI Studio is only the manual import, preview, and publishing surface; it is not used for routine source maintenance.

## Cost and safety boundaries

- Workflows are manually triggered to avoid spending Actions minutes on every commit.
- PostgreSQL runs as a temporary GitHub-hosted service for the duration of a test job.
- No paid cloud database, billing activation, production database, or external deployment is used by these checks.
