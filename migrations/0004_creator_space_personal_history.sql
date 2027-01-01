-- FriendCheck D1 (SQLite) Migration 0004: opt-in personal attempt history sync.
-- Personal participant history is a separate user-owned domain and never feeds
-- creator-side participant submissions, quiz leaderboards, or official statistics.
-- All timestamps are Unix epoch milliseconds (UTC).

ALTER TABLE creator_spaces
  ADD COLUMN sync_personal_history INTEGER NOT NULL DEFAULT 0
  CHECK (sync_personal_history IN (0, 1));

CREATE TABLE IF NOT EXISTS creator_personal_attempts (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  source_attempt_id TEXT NOT NULL,
  source_device_id TEXT REFERENCES creator_devices (id) ON DELETE SET NULL,
  quiz_id TEXT NOT NULL,
  quiz_title TEXT NOT NULL,
  player_name TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score >= 0),
  total_questions INTEGER NOT NULL CHECK (total_questions BETWEEN 1 AND 10),
  percentage REAL NOT NULL CHECK (percentage BETWEEN 0 AND 100),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
  answers_json TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  imported_at INTEGER NOT NULL,
  UNIQUE (space_id, source_attempt_id),
  CHECK (score <= total_questions)
);

CREATE INDEX IF NOT EXISTS creator_personal_attempts_space_sequence_idx
  ON creator_personal_attempts (space_id, sequence);

CREATE INDEX IF NOT EXISTS creator_personal_attempts_space_quiz_idx
  ON creator_personal_attempts (space_id, quiz_id, completed_at DESC);
