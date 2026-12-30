# FriendCheck Architecture

## Overview

FriendCheck is a mobile-first social quiz website built with **React 19 + TypeScript + Vite 6 + Tailwind CSS v4** and an **Express 5** backend connected to **PostgreSQL 18.7** via **Drizzle ORM**.

No user registration, email, password, or Google login is required for creators or participants.

## Environments & Database

- **Development Database**: `cloud_sql_development_database` on Cloud SQL Developer Edition instance `ai-studio-c1739b07` (project `cohesive-chain-l2w8r`, region `asia-southeast1`, PostgreSQL 18.7). **Approved for disposable dev/testing data only.**
- **Production Database**: Not provisioned yet. Zero Cloud Billing accounts or paid infrastructure have been attached.
- **Database Credentials**: Loaded server-side via platform-injected `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME` environment variables (`src/db/index.ts`).

## Database Schema (`src/db/schema.ts`)

- `quizzes`: quiz metadata, opaque `slug`, `is_public` (default `false`), `is_closed` (default `false`), `is_locked`, `submission_count`, `recovery_code_hash` (`scrypt`), lockout counters (`recovery_failed_attempts`, `recovery_locked_until`), `deleted_at` (30-day recoverable deletion; indexed by `quizzes_deleted_at_idx`).
- `quiz_questions`: ordered questions, `options` (`jsonb`), private `correct_option_index`, private post-submit `note`.
- `creator_sessions`: many-to-many link `(token_hash, quiz_id)` allowing one `HttpOnly` `fc_creator` cookie (`Path=/api`) to authorize only the quizzes created or unlocked by that browser.
- `play_sessions`: server-recorded `started_at` and `submitted_at` per `(quiz_id, participant_token_hash)` so submission duration cannot be forged by the client.
- `attempts`: scored attempts with `player_name`, `score`, `total_questions`, `percentage`, server-computed `duration_seconds`, and unique `(quiz_id, participant_token_hash)`.
- `attempt_answers`: per-question selected option and correctness flag (visible only to the participant who submitted and the authorized creator).
- `rate_limits`: persistent PostgreSQL-backed rate-limit windows (`key`, `count`, `reset_at`).

## API Endpoints (`server.ts`)

### Public & Participant

- `GET /api/health`, `GET /api/health/db` — health checks
- `GET /api/quizzes` — lists **only** explicitly public quizzes (`is_public = true` and not soft-deleted); never leaks private quizzes or answer keys
- `GET /api/quizzes/:slug` — public quiz retrieval; strictly omits `correctOptionIndex`, `note`, and `recoveryCodeHash`
- `GET /api/quizzes/:slug/leaderboard` — ranked public scores (no individual answers or hashes)
- `POST /api/quizzes/:slug/play` — records immutable server `started_at` timestamp (rejects closed quizzes with `403`)
- `POST /api/quizzes/:slug/attempts` — strict Zod validation (rejects client `durationSeconds`), server-side scoring inside `FOR UPDATE` quiz transaction, atomic lock on first submission, duplicate rejection (`409`)
- `GET /api/quizzes/:slug/my-result` — returns only the caller's own completed result scoped to `fc_participant` cookie

### Creator (Protected by `HttpOnly` `fc_creator` cookie)

- `POST /api/quizzes` — creates quiz (default 5 questions, max 10, default private-by-link), returns one-time `recoveryCode`
- `GET /api/my-quizzes` — lists **only** quizzes linked to the caller's `fc_creator` cookie
- `POST /api/my-quizzes/logout` — revokes all creator sessions for the caller's cookie
- `POST /api/quizzes/:slug/creator/session` — unlocks creator access via recovery code (`scrypt` + `timingSafeEqual`), 5-failure 15-minute lockout (`429`)
- `POST /api/quizzes/:slug/restore` — explicitly restores a deleted quiz within 30 days using its quiz link or ID, original recovery code, and the same lockout/rate-limit controls; restored quizzes are private and closed
- `POST /api/quizzes/:slug/creator/logout` — revokes creator access for a single quiz
- `GET /api/quizzes/:slug/creator` — creator quiz details with answer key
- `GET /api/quizzes/:slug/dashboard` — creator stats, leaderboard, participants list with individual answer breakdowns, and read-only answer key
- `PATCH /api/quizzes/:slug` — updates presentation, `isPublic`, and `isClosed` anytime; blocks question edits with `409` after first submission
- `DELETE /api/quizzes/:slug` — immediately hides and closes the quiz, records `deleted_at`, and revokes creator sessions; recovery is allowed for 30 days

## Security Controls

1. **No client-exposed answer keys**: Public endpoints explicitly project public columns only.
2. **Trusted server-side scoring & timing**: Scoring and `durationSeconds` execute strictly on the backend inside PostgreSQL transactions using `play_sessions.started_at`.
3. **Atomic locking & concurrency safety**: `FOR UPDATE` row locking serializes first submission vs question edits and recovery-code lockout increments.
4. **Recovery-code security**: Codes (`FC-XXXX-XXXX-XXXX`) are displayed once and stored only as salted `scrypt` hashes compared via `crypto.timingSafeEqual`.
5. **Cookie-only creator auth**: `fc_creator` uses `HttpOnly`, `SameSite=Lax`, `Path=/api`, and `Secure` over HTTPS. No auth credentials are stored in `localStorage` or `sessionStorage`.
6. **Trusted client IP & persistent rate limiting**: Uses Express `req.ip` with `trust proxy: 1` (ignores spoofed leftmost `X-Forwarded-For` values), bounded in-memory limiter for high-frequency reads, and PostgreSQL `rate_limits` table for writes and recovery auth.
7. **Safe error responses**: Only `AppHttpError` messages are returned to clients; unexpected errors return generic 500 JSON responses without stack traces or SQL details.
8. **Abuse filtering**: Zod validation applies server-side language checks to nicknames, creator names, quiz titles/descriptions, question prompts, options, and notes. Participant nicknames also reject reserved staff/brand identities after Unicode and invisible-character normalization. This is an English-language baseline text filter, not comprehensive human moderation; localized coverage and human reporting/review remain future work.
9. **Deleted quiz retention**: Restoration checks the timestamp in a locked transaction, so expiry is enforced even if cleanup is delayed. A bounded PostgreSQL cleanup worker deletes expired quizzes in batches; foreign-key cascades remove linked participant data.

## Localization Readiness

Core English copy is centralized in `src/i18n/en.ts`, and `quizzes.locale` supports `'en'` and `'hi'` for future Hindi UI support.

## Privacy and retention

- The footer privacy disclosure describes quiz and participant data, creator/participant cookies, browser local storage, and the 30-day deletion/recovery lifecycle.
- Active quizzes and results remain until creator deletion. Deleted quiz data is recoverable for 30 days, then is eligible for permanent deletion from the live database.
- Cleanup runs at startup, every five minutes while an instance is active, and on the first request after an idle interval. An idle or scale-to-zero host may delay physical purge until the next request; restore is still rejected after expiry.
- Database backup retention is not yet independently verified. Live-database deletion does not imply immediate erasure from backups.

## Known Limitations

- **Repeat-submission prevention**: Cookie-based deduplication prevents accidental repeat submissions in the same browser session, but clearing cookies or switching browsers allows a new attempt without requiring accounts.
- **Embedded preview iframe**: Third-party iframe cookie policies inside the AI Studio preview pane may restrict `HttpOnly` cookie persistence differently than top-level browser navigation; always verify top-level URL behavior during controlled testing.
- **Developer Edition**: Cloud SQL Developer Edition is strictly for development/testing. Production launch requires a separately provisioned production database, tested backup/restore plan, and migration procedure.
- **GitHub sync**: This AI Studio workspace snapshot has no `.git` directory; `PRODUCT_SPEC.md`, `IMPLEMENTATION_PLAN.md`, and `AI_INSTRUCTIONS.md` live in the external repository and were not present inside the container.

## Search engine visibility and SEO

- The Express server serves `/robots.txt` and a database-backed `/sitemap.xml`.
- The sitemap includes curated public guides and only quizzes that are explicitly public, open, and not soft-deleted.
- Public quizzes have clean `/quizzes/:slug/` HTML responses with per-quiz title, description, canonical and social metadata. The response selects metadata only; question and answer data remain in the existing API.
- Private-by-link, deleted and closed quizzes are excluded from the sitemap. Closed public quiz pages are marked noindex. Legacy `/?quiz=...` links remain supported; non-public or deleted slugs receive noindex metadata without exposing their title.
- Public quiz share URLs use the clean canonical route. Private quizzes continue to use their opaque query-string link.
- Curated, crawlable guides live under `/guides/`. Homepage and guide metadata include canonical URLs and conservative JSON-LD structured data.
- See `docs/SEO.md` for route inventory, privacy rules and verification details.
