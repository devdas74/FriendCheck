-- FriendCheck D1 Migration 0007: durable Creator Space sync deletion markers.
-- Tombstones contain no quiz content. They survive the 30-day quiz-content purge
-- until the browser confirms that the deletion marker was written to Google Drive.

CREATE TABLE IF NOT EXISTS creator_space_sync_tombstones (
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  quiz_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  deleted_at INTEGER NOT NULL,
  drive_synced_at INTEGER,
  PRIMARY KEY (space_id, quiz_id)
);

CREATE INDEX IF NOT EXISTS creator_space_sync_tombstones_pending_idx
  ON creator_space_sync_tombstones (space_id, drive_synced_at, deleted_at);

-- Backfill soft-deleted owned quizzes so the first sync after migration cannot
-- resurrect an already-deleted quiz from an older Drive snapshot.
INSERT INTO creator_space_sync_tombstones (
  space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
)
SELECT
  ownership.space_id,
  quizzes.id,
  quizzes.slug,
  quizzes.revision,
  quizzes.deleted_at,
  NULL
FROM quizzes
INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = quizzes.id
WHERE quizzes.deleted_at IS NOT NULL
ON CONFLICT (space_id, quiz_id) DO UPDATE SET
  slug = excluded.slug,
  revision = MAX(creator_space_sync_tombstones.revision, excluded.revision),
  deleted_at = MAX(creator_space_sync_tombstones.deleted_at, excluded.deleted_at),
  drive_synced_at = NULL;

-- Record every future soft deletion, including deletions initiated by older
-- application code paths. The trigger runs in the same D1 statement/transaction.
CREATE TRIGGER IF NOT EXISTS creator_space_sync_tombstone_on_delete
AFTER UPDATE OF deleted_at ON quizzes
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  INSERT INTO creator_space_sync_tombstones (
    space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
  )
  SELECT
    ownership.space_id,
    NEW.id,
    NEW.slug,
    NEW.revision,
    NEW.deleted_at,
    NULL
  FROM quiz_space_ownership ownership
  WHERE ownership.quiz_id = NEW.id
  ON CONFLICT (space_id, quiz_id) DO UPDATE SET
    slug = excluded.slug,
    revision = MAX(creator_space_sync_tombstones.revision, excluded.revision),
    deleted_at = excluded.deleted_at,
    drive_synced_at = NULL;
END;

-- Restoring a quiz supersedes its prior deletion marker. Its newer active
-- revision will be represented by the normal quiz sync-state record.
CREATE TRIGGER IF NOT EXISTS creator_space_sync_tombstone_on_restore
AFTER UPDATE OF deleted_at ON quizzes
WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL
BEGIN
  DELETE FROM creator_space_sync_tombstones
  WHERE quiz_id = NEW.id
    AND space_id = (
      SELECT space_id FROM quiz_space_ownership WHERE quiz_id = NEW.id
    )
    AND slug = NEW.slug;
END;
