-- FriendCheck D1 Migration 0006: resumable Creator Space backup restoration.
-- Restore staging is metadata inside the existing D1 database, not a separate backup service.
-- Live quizzes remain private and unavailable to participants until the whole restore completes.

CREATE TABLE IF NOT EXISTS creator_space_restore_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  source_space_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('same_space', 'clone')),
  status TEXT NOT NULL DEFAULT 'staging'
    CHECK (status IN ('staging', 'preflighting', 'preflighted', 'restoring', 'completed', 'failed')),
  expected_quiz_count INTEGER NOT NULL CHECK (expected_quiz_count >= 0),
  expected_question_count INTEGER NOT NULL CHECK (expected_question_count >= 0),
  expected_attempt_count INTEGER NOT NULL CHECK (expected_attempt_count >= 0),
  expected_personal_attempt_count INTEGER NOT NULL CHECK (expected_personal_attempt_count >= 0),
  expected_manifest_chunks INTEGER NOT NULL CHECK (expected_manifest_chunks >= 1),
  target_space_revision INTEGER NOT NULL CHECK (target_space_revision >= 1),
  snapshot_hash TEXT NOT NULL CHECK (length(snapshot_hash) = 64),
  preferences_json TEXT NOT NULL CHECK (json_valid(preferences_json)),
  preferences_restored INTEGER NOT NULL DEFAULT 0 CHECK (preferences_restored IN (0, 1)),
  preflight_cursor INTEGER NOT NULL DEFAULT 0 CHECK (preflight_cursor >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS creator_space_restore_one_active_uidx
  ON creator_space_restore_jobs (space_id)
  WHERE status IN ('staging', 'preflighting', 'preflighted', 'restoring');

CREATE INDEX IF NOT EXISTS creator_space_restore_expiry_idx
  ON creator_space_restore_jobs (status, expires_at);

CREATE TABLE IF NOT EXISTS creator_space_restore_manifest_chunks (
  restore_id TEXT NOT NULL REFERENCES creator_space_restore_jobs (id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  payload_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (restore_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS creator_space_restore_objects (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  restore_id TEXT NOT NULL REFERENCES creator_space_restore_jobs (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('quiz', 'question', 'attempt', 'personal_attempt')),
  source_id TEXT NOT NULL,
  source_quiz_id TEXT,
  target_id TEXT,
  source_slug TEXT,
  target_slug TEXT,
  payload_json TEXT CHECK (payload_json IS NULL OR json_valid(payload_json)),
  expected_participant_count INTEGER NOT NULL DEFAULT 0 CHECK (expected_participant_count >= 0),
  status TEXT NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'ready', 'restored')),
  UNIQUE (restore_id, kind, source_id),
  UNIQUE (restore_id, kind, target_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS creator_space_restore_target_slug_uidx
  ON creator_space_restore_objects (restore_id, target_slug)
  WHERE kind = 'quiz' AND target_slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS creator_space_restore_objects_quiz_idx
  ON creator_space_restore_objects (restore_id, source_quiz_id, kind, status);

ALTER TABLE quizzes
  ADD COLUMN restore_pending INTEGER NOT NULL DEFAULT 0
  CHECK (restore_pending IN (0, 1));

ALTER TABLE quizzes
  ADD COLUMN restore_id TEXT REFERENCES creator_space_restore_jobs (id) ON DELETE SET NULL;

ALTER TABLE play_sessions
  ADD COLUMN restore_id TEXT REFERENCES creator_space_restore_jobs (id) ON DELETE SET NULL;

ALTER TABLE creator_personal_attempts
  ADD COLUMN restore_id TEXT REFERENCES creator_space_restore_jobs (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS quizzes_restore_pending_idx
  ON quizzes (restore_pending, restore_id);

-- A pending restore may insert only play sessions carrying the matching restore ID.
-- Normal participant requests cannot submit to an incomplete restore.
DROP TRIGGER IF EXISTS attempts_require_open_quiz;
CREATE TRIGGER attempts_require_open_quiz
BEFORE INSERT ON attempts
BEGIN
  SELECT RAISE(ABORT, 'QUIZ_CLOSED_OR_DELETED')
  WHERE NOT EXISTS (
    SELECT 1
    FROM quizzes q
    WHERE q.id = NEW.quiz_id
      AND q.deleted_at IS NULL
      AND q.is_closed = 0
      AND (
        q.restore_pending = 0
        OR EXISTS (
          SELECT 1
          FROM play_sessions ps
          WHERE ps.quiz_id = q.id
            AND ps.participant_token_hash = NEW.participant_token_hash
            AND ps.restore_id = q.restore_id
            AND q.restore_id IS NOT NULL
        )
      )
  );
END;
