-- Rollback Migration 040: Email notification deduplication log

BEGIN;

DROP INDEX IF EXISTS idx_email_notification_dedup_tree_recipient;
DROP TABLE IF EXISTS email_notification_dedup;

COMMIT;
