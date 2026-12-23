-- Migration 040: Email notification deduplication log
-- Prevents duplicate email notifications (e.g. when both a database trigger
-- and a webhook handler attempt to send a tree verification email).

BEGIN;

CREATE TABLE IF NOT EXISTS email_notification_dedup (
  dedup_key         TEXT PRIMARY KEY,
  notification_type TEXT NOT NULL,
  tree_id           TEXT NOT NULL,
  recipient_email   TEXT NOT NULL,
  source            TEXT NOT NULL DEFAULT 'unknown',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_notification_dedup_tree_recipient
  ON email_notification_dedup (notification_type, tree_id, recipient_email);

COMMIT;
