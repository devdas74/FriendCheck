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

The temporary database is not the Google Cloud development database. Test data is discarded with the job.

### UI Verification

Workflow: `.github/workflows/ui-verification.yml`

It starts its own temporary PostgreSQL 16 service and runs Playwright in desktop Chromium and a Pixel 7 mobile Chromium profile.

The browser journey covers:
- Home and create navigation.
- Quiz creation and recovery-code display.
- Keyboard activation of the publish action.
- Participant quiz start and submission.
- Creator dashboard and leaderboard.
- Participant answer review.
- Presentation-only editing after the first submission.
- Creator sign-out and recovery-code re-entry.
- WhatsApp sharing link.
- Horizontal overflow, page errors, application console errors, and failed API requests.

Failure traces and test reports are uploaded for three days to help diagnose browser-only failures.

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
