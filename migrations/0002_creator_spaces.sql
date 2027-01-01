-- FriendCheck D1 (SQLite) Migration 0002: Accountless Creator Spaces
-- Strictly additive migration preserving all tables, columns, indexes, triggers,
-- legacy per-quiz recovery codes, and legacy creator_sessions from 0001_initial.sql.
-- All timestamps are Unix epoch milliseconds (UTC).
-- All booleans are INTEGER constrained to 0 or 1.

-- Durable, opaque ownership boundary for a creator across multiple linked devices.
-- The space id itself is never a credential or authorization token.
CREATE TABLE IF NOT EXISTS creator_spaces (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  default_creator_name TEXT,
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi')),
  default_is_public INTEGER NOT NULL DEFAULT 0 CHECK (default_is_public IN (0, 1)),
  -- Forward-compatibility field only; no billing, payments, or paid tiers exist.
  entitlement_tier TEXT NOT NULL DEFAULT 'free' CHECK (entitlement_tier IN ('free')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS creator_spaces_status_idx ON creator_spaces (status);

-- Each linked browser/device gets its own record and can be renamed or revoked independently.
CREATE TABLE IF NOT EXISTS creator_devices (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  device_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_reason TEXT
);

CREATE INDEX IF NOT EXISTS creator_devices_space_status_idx
  ON creator_devices (space_id, status, last_seen_at DESC);

-- Independent opaque session tokens per linked device; only SHA-256 hashes are stored.
CREATE TABLE IF NOT EXISTS creator_device_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  device_id TEXT NOT NULL REFERENCES creator_devices (id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS creator_device_sessions_device_idx
  ON creator_device_sessions (device_id, revoked_at);
CREATE INDEX IF NOT EXISTS creator_device_sessions_space_idx
  ON creator_device_sessions (space_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS creator_device_sessions_expires_idx
  ON creator_device_sessions (expires_at);

-- Separate high-entropy Creator Space recovery key verifiers (PBKDF2-HMAC-SHA256).
-- Rotation atomically marks the previous verifier as 'rotated' and inserts a new 'active' one.
CREATE TABLE IF NOT EXISTS creator_space_recovery (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  key_lookup_hash TEXT NOT NULL UNIQUE,
  verifier_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotated')),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until INTEGER,
  created_at INTEGER NOT NULL,
  rotated_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS creator_space_recovery_active_uidx
  ON creator_space_recovery (space_id)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS creator_space_recovery_space_version_uidx
  ON creator_space_recovery (space_id, key_version);
CREATE INDEX IF NOT EXISTS creator_space_recovery_lookup_status_idx
  ON creator_space_recovery (key_lookup_hash, status);

-- Short-lived, one-time QR/manual device pairing challenges.
-- Scanning or inspecting never grants access; explicit approval by an active device is required.
CREATE TABLE IF NOT EXISTS device_pairings (
  id TEXT PRIMARY KEY NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  confirmation_code TEXT NOT NULL,
  requester_label TEXT NOT NULL,
  requester_device_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'consumed', 'expired')),
  approved_space_id TEXT REFERENCES creator_spaces (id) ON DELETE CASCADE,
  approved_by_device_id TEXT REFERENCES creator_devices (id) ON DELETE SET NULL,
  issued_device_id TEXT REFERENCES creator_devices (id) ON DELETE SET NULL,
  issued_session_id TEXT REFERENCES creator_device_sessions (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER,
  rejected_at INTEGER,
  consumed_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS device_pairings_active_code_uidx
  ON device_pairings (confirmation_code)
  WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS device_pairings_status_expires_idx
  ON device_pairings (status, expires_at);
CREATE INDEX IF NOT EXISTS device_pairings_approved_space_idx
  ON device_pairings (approved_space_id, status);

-- Enforces that each quiz belongs to at most one Creator Space (quiz_id is PK).
-- Legacy quizzes remain unassigned until explicitly claimed per quiz with ownership proof.
CREATE TABLE IF NOT EXISTS quiz_space_ownership (
  quiz_id TEXT PRIMARY KEY NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  claim_method TEXT NOT NULL CHECK (claim_method IN ('created', 'legacy_session', 'legacy_recovery_code')),
  claimed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS quiz_space_ownership_space_idx
  ON quiz_space_ownership (space_id, claimed_at DESC);

-- Idempotent provenance ledger for explicit browser-local data imports into a Creator Space.
-- Personal participant history is intentionally excluded from creator-side imports.
CREATE TABLE IF NOT EXISTS creator_local_imports (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  dedup_key TEXT NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('creator_preference', 'legacy_quiz_claim_ref')),
  source_key TEXT NOT NULL,
  source_updated_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('imported', 'skipped')),
  imported_at INTEGER NOT NULL,
  UNIQUE (space_id, dedup_key)
);

CREATE INDEX IF NOT EXISTS creator_local_imports_space_idx
  ON creator_local_imports (space_id, imported_at DESC);

-- Additive optimistic concurrency revision column for quizzes (defaults to 1 for existing rows).
ALTER TABLE quizzes ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);

-- Database-level security & concurrency triggers.

-- Once a quiz is owned by a Creator Space, it can never be reassigned to another Space.
CREATE TRIGGER IF NOT EXISTS quiz_space_ownership_immutable_space
BEFORE UPDATE OF space_id ON quiz_space_ownership
WHEN OLD.space_id != NEW.space_id
BEGIN
  SELECT RAISE(ABORT, 'QUIZ_ALREADY_OWNED');
END;

-- Prevent inserting a device session for a revoked device.
CREATE TRIGGER IF NOT EXISTS creator_device_sessions_require_active_device
BEFORE INSERT ON creator_device_sessions
BEGIN
  SELECT RAISE(ABORT, 'DEVICE_REVOKED')
  WHERE NOT EXISTS (
    SELECT 1 FROM creator_devices
    WHERE id = NEW.device_id
      AND space_id = NEW.space_id
      AND status = 'active'
      AND revoked_at IS NULL
  );
END;

-- Enforce valid one-way pairing transitions even under concurrent isolates.
CREATE TRIGGER IF NOT EXISTS device_pairings_valid_transition
BEFORE UPDATE OF status ON device_pairings
WHEN OLD.status != NEW.status
BEGIN
  SELECT RAISE(ABORT, 'INVALID_PAIRING_TRANSITION')
  WHERE NOT (
    (OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected', 'expired'))
    OR (OLD.status = 'approved' AND NEW.status IN ('consumed', 'expired', 'rejected'))
  );
END;

-- Prevent approving a pairing without server-resolved space and approving device IDs.
CREATE TRIGGER IF NOT EXISTS device_pairings_approve_requires_space
BEFORE UPDATE OF status ON device_pairings
WHEN NEW.status = 'approved'
  AND (NEW.approved_space_id IS NULL OR NEW.approved_by_device_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'PAIRING_SPACE_REQUIRED');
END;

-- Prevent marking a pairing as consumed without recording the issued device and session.
CREATE TRIGGER IF NOT EXISTS device_pairings_consume_requires_session
BEFORE UPDATE OF status ON device_pairings
WHEN NEW.status = 'consumed'
  AND (NEW.issued_device_id IS NULL OR NEW.issued_session_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'PAIRING_SESSION_REQUIRED');
END;
