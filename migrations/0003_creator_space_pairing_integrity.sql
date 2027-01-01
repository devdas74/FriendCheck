-- FriendCheck D1 (SQLite) Migration 0003: Creator Space pairing integrity
-- Additive only. Prevent approved pairings from surviving approver revocation.

CREATE TRIGGER IF NOT EXISTS device_pairings_expire_on_approver_revocation
AFTER UPDATE OF status, revoked_at ON creator_devices
WHEN OLD.status = 'active'
  AND (NEW.status = 'revoked' OR NEW.revoked_at IS NOT NULL)
BEGIN
  UPDATE device_pairings
  SET status = 'expired'
  WHERE approved_by_device_id = NEW.id
    AND status = 'approved';
END;

CREATE TRIGGER IF NOT EXISTS device_pairings_approve_requires_active_approver
BEFORE UPDATE OF status ON device_pairings
WHEN NEW.status = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'PAIRING_APPROVER_INACTIVE')
  WHERE NEW.approved_space_id IS NULL
     OR NEW.approved_by_device_id IS NULL
     OR NEW.approved_at IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM creator_devices d
       INNER JOIN creator_spaces sp ON sp.id = d.space_id
       INNER JOIN creator_device_sessions s
         ON s.device_id = d.id AND s.space_id = sp.id
       WHERE d.id = NEW.approved_by_device_id
         AND d.space_id = NEW.approved_space_id
         AND d.status = 'active'
         AND d.revoked_at IS NULL
         AND sp.status = 'active'
         AND s.revoked_at IS NULL
         AND s.expires_at > NEW.approved_at
     );
END;

CREATE TRIGGER IF NOT EXISTS device_pairings_consume_requires_active_approver
BEFORE UPDATE OF status ON device_pairings
WHEN NEW.status = 'consumed'
BEGIN
  SELECT RAISE(ABORT, 'PAIRING_APPROVER_INACTIVE')
  WHERE NEW.approved_space_id IS NULL
     OR NEW.approved_by_device_id IS NULL
     OR NEW.consumed_at IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM creator_devices d
       INNER JOIN creator_spaces sp ON sp.id = d.space_id
       INNER JOIN creator_device_sessions s
         ON s.device_id = d.id AND s.space_id = sp.id
       WHERE d.id = NEW.approved_by_device_id
         AND d.space_id = NEW.approved_space_id
         AND d.status = 'active'
         AND d.revoked_at IS NULL
         AND sp.status = 'active'
         AND s.revoked_at IS NULL
         AND s.expires_at > NEW.consumed_at
     );
END;

CREATE TRIGGER IF NOT EXISTS device_pairings_consume_requires_active_issued_session
BEFORE UPDATE OF status ON device_pairings
WHEN NEW.status = 'consumed'
BEGIN
  SELECT RAISE(ABORT, 'PAIRING_ISSUED_SESSION_INVALID')
  WHERE NEW.issued_device_id IS NULL
     OR NEW.issued_session_id IS NULL
     OR NEW.consumed_at IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM creator_devices d
       INNER JOIN creator_device_sessions s
         ON s.device_id = d.id AND s.space_id = d.space_id
       WHERE d.id = NEW.issued_device_id
         AND d.space_id = NEW.approved_space_id
         AND d.status = 'active'
         AND d.revoked_at IS NULL
         AND s.id = NEW.issued_session_id
         AND s.revoked_at IS NULL
         AND s.expires_at > NEW.consumed_at
     );
END;
