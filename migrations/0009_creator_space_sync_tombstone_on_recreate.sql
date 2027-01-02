-- Clear a deletion marker only when the restored quiz is re-owned by the
-- same Creator Space. Do not clear a different Space's marker when a clone
-- happens to preserve the same globally-available quiz ID and slug.

CREATE TRIGGER IF NOT EXISTS creator_space_sync_tombstone_on_recreate
AFTER INSERT ON quiz_space_ownership
BEGIN
  DELETE FROM creator_space_sync_tombstones
  WHERE space_id = NEW.space_id
    AND quiz_id = NEW.quiz_id
    AND slug = (
      SELECT slug FROM quizzes WHERE id = NEW.quiz_id
    );
END;
