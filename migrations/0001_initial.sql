-- FriendCheck D1 (SQLite) Initial Schema Migration
-- Compatible with Cloudflare D1. All timestamps are Unix epoch milliseconds (UTC).
-- All booleans are INTEGER constrained to 0 or 1.
-- All JSON arrays are stored as TEXT verified with json_valid().
-- D1 enforces foreign keys automatically; local SQLite tooling should enable PRAGMA foreign_keys = ON.

CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Friendship', 'Habits', 'Music', 'Food', 'Pop Culture')),
  creator_name TEXT NOT NULL,
  cover_key TEXT CHECK (cover_key IS NULL OR cover_key IN ('hero', 'weekend', 'music', 'food')),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi')),
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  is_closed INTEGER NOT NULL DEFAULT 0 CHECK (is_closed IN (0, 1)),
  recovery_code_hash TEXT NOT NULL,
  recovery_failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (recovery_failed_attempts >= 0),
  recovery_locked_until INTEGER,
  is_locked INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0, 1)),
  submission_count INTEGER NOT NULL DEFAULT 0 CHECK (submission_count >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS quizzes_created_at_idx ON quizzes (created_at DESC);
CREATE INDEX IF NOT EXISTS quizzes_category_idx ON quizzes (category);
CREATE INDEX IF NOT EXISTS quizzes_deleted_at_idx ON quizzes (deleted_at);
CREATE INDEX IF NOT EXISTS quizzes_public_open_idx ON quizzes (is_public, is_closed, deleted_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS quiz_questions (
  id TEXT PRIMARY KEY NOT NULL,
  quiz_id TEXT NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0 AND position < 10),
  prompt TEXT NOT NULL,
  options TEXT NOT NULL CHECK (json_valid(options) AND json_type(options) = 'array'),
  correct_option_index INTEGER NOT NULL CHECK (correct_option_index >= 0 AND correct_option_index <= 3),
  note TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS quiz_questions_quiz_position_uidx ON quiz_questions (quiz_id, position);

-- Many-to-many mapping between a hashed HttpOnly creator browser token and authorized quizzes
CREATE TABLE IF NOT EXISTS creator_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  quiz_id TEXT NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS creator_sessions_token_quiz_uidx ON creator_sessions (token_hash, quiz_id);
CREATE INDEX IF NOT EXISTS creator_sessions_quiz_id_idx ON creator_sessions (quiz_id);
CREATE INDEX IF NOT EXISTS creator_sessions_expires_at_idx ON creator_sessions (expires_at);

-- Server-recorded start timestamps prevent client manipulation of submission duration
CREATE TABLE IF NOT EXISTS play_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  quiz_id TEXT NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
  participant_token_hash TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  submitted_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS play_sessions_quiz_participant_uidx ON play_sessions (quiz_id, participant_token_hash);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY NOT NULL,
  quiz_id TEXT NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
  participant_token_hash TEXT NOT NULL,
  player_name TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score >= 0),
  total_questions INTEGER NOT NULL CHECK (total_questions >= 1 AND total_questions <= 10),
  percentage INTEGER NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 1 AND duration_seconds <= 36000),
  completed_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS attempts_quiz_participant_uidx ON attempts (quiz_id, participant_token_hash);
CREATE INDEX IF NOT EXISTS attempts_quiz_score_idx ON attempts (quiz_id, percentage DESC, score DESC, duration_seconds ASC, completed_at ASC);
CREATE INDEX IF NOT EXISTS attempts_quiz_completed_idx ON attempts (quiz_id, completed_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS attempt_answers (
  id TEXT PRIMARY KEY NOT NULL,
  attempt_id TEXT NOT NULL REFERENCES attempts (id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES quiz_questions (id) ON DELETE CASCADE,
  selected_option_index INTEGER NOT NULL CHECK (selected_option_index >= 0 AND selected_option_index <= 3),
  is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1))
);

CREATE UNIQUE INDEX IF NOT EXISTS attempt_answers_attempt_question_uidx ON attempt_answers (attempt_id, question_id);

-- Persistent rate-limit windows stored in D1 (no paid Redis / Durable Objects required)
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  reset_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS rate_limits_reset_at_idx ON rate_limits (reset_at);

-- Database-level concurrency guards (replace PostgreSQL row locking semantics)

-- Prevent editing, inserting, or deleting questions once a live quiz is locked or has submissions.
-- Allows ON DELETE CASCADE cleanup when deleted_at IS NOT NULL during expired-quiz purge.
CREATE TRIGGER IF NOT EXISTS quiz_questions_lock_insert
BEFORE INSERT ON quiz_questions
BEGIN
  SELECT RAISE(ABORT, 'QUIZ_LOCKED')
  WHERE EXISTS (
    SELECT 1 FROM quizzes
    WHERE id = NEW.quiz_id
      AND deleted_at IS NULL
      AND (is_locked = 1 OR submission_count > 0)
  );
END;

CREATE TRIGGER IF NOT EXISTS quiz_questions_lock_update
BEFORE UPDATE ON quiz_questions
BEGIN
  SELECT RAISE(ABORT, 'QUIZ_LOCKED')
  WHERE EXISTS (
    SELECT 1 FROM quizzes
    WHERE id = OLD.quiz_id
      AND deleted_at IS NULL
      AND (is_locked = 1 OR submission_count > 0)
  );
END;

CREATE TRIGGER IF NOT EXISTS quiz_questions_lock_delete
BEFORE DELETE ON quiz_questions
BEGIN
  SELECT RAISE(ABORT, 'QUIZ_LOCKED')
  WHERE EXISTS (
    SELECT 1 FROM quizzes
    WHERE id = OLD.quiz_id
      AND deleted_at IS NULL
      AND (is_locked = 1 OR submission_count > 0)
  );
END;

-- Prevent inserting an attempt against a closed, deleted, or missing quiz even under races.
CREATE TRIGGER IF NOT EXISTS attempts_require_open_quiz
BEFORE INSERT ON attempts
BEGIN
  SELECT RAISE(ABORT, 'QUIZ_CLOSED_OR_DELETED')
  WHERE NOT EXISTS (
    SELECT 1 FROM quizzes
    WHERE id = NEW.quiz_id
      AND deleted_at IS NULL
      AND is_closed = 0
  );
END;

-- Prevent inserting an attempt without a server-recorded play session.
CREATE TRIGGER IF NOT EXISTS attempts_require_play_session
BEFORE INSERT ON attempts
BEGIN
  SELECT RAISE(ABORT, 'PLAY_SESSION_MISSING')
  WHERE NOT EXISTS (
    SELECT 1 FROM play_sessions
    WHERE quiz_id = NEW.quiz_id
      AND participant_token_hash = NEW.participant_token_hash
  );
END;
