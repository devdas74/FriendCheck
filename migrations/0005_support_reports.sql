-- FriendCheck D1 Migration 0005: anonymous Help & Support reports.
-- Reports are independent of Creator Space and quiz ownership.
CREATE TABLE IF NOT EXISTS support_reports (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('bug', 'creator_space', 'quiz_results', 'privacy_safety', 'suggestion', 'other')),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 10 AND 3000),
  email TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'investigating', 'resolved', 'closed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS support_reports_status_created_idx
  ON support_reports (status, created_at DESC);
