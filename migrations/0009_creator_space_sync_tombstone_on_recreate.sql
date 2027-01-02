-- FriendCheck D1 Migration 0009: clear a deletion marker when the same
-- quiz identity is restored from an encrypted backup after content purge.

CREATE TRIGGER IF NOT EXISTS creator_space_sync_tombstone_on_recreate
AFTER INSERT ON quizzes
BEGIN
  DELETE FROM creator_space_sync_tombstones
  WHERE quiz_id = NEW.id AND slug = NEW.slug;
END;
