-- FriendCheck D1 Migration 0008: serialize cooperating browser-driven Drive syncs.
-- This table stores only a short-lived coordination lease, never backup content.
-- A lease is bound to the authenticated device session and expires automatically.

CREATE TABLE IF NOT EXISTS creator_space_sync_leases (
  space_id TEXT PRIMARY KEY NOT NULL REFERENCES creator_spaces (id) ON DELETE CASCADE,
  lease_id TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL REFERENCES creator_devices (id) ON DELETE CASCADE,
  acquired_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > acquired_at)
);

CREATE INDEX IF NOT EXISTS creator_space_sync_leases_expiry_idx
  ON creator_space_sync_leases (expires_at);
