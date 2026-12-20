-- Monthly forest health newsletter (#1703)
--
-- Editions are authored in the admin CMS, scheduled, and fanned out by
-- lib/workers/forest-health-newsletter.ts to every sponsor who opted in via
-- their notification preferences. Each delivery carries a personalised
-- section built from the sponsor's own trees at send time.
BEGIN;

CREATE TABLE IF NOT EXISTS sponsor_newsletter_preferences (
  wallet      TEXT PRIMARY KEY,
  email       TEXT CHECK (email IS NULL OR char_length(email) <= 254),
  opted_in    BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- An opted-in sponsor must have somewhere to receive the newsletter.
  CHECK (NOT opted_in OR (email IS NOT NULL AND btrim(email) <> ''))
);

CREATE INDEX IF NOT EXISTS idx_sponsor_newsletter_opted_in
  ON sponsor_newsletter_preferences (wallet) WHERE opted_in = TRUE;

CREATE TABLE IF NOT EXISTS forest_health_newsletters (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Edition month, 'YYYY-MM'. One edition per month.
  edition            TEXT NOT NULL UNIQUE CHECK (edition ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  subject            TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  platform_news      TEXT NOT NULL DEFAULT '',
  featured_story     TEXT NOT NULL DEFAULT '',
  species_spotlight  TEXT NOT NULL DEFAULT '',
  conservation_tip   TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'sending', 'sent')),
  scheduled_for      TIMESTAMPTZ,
  started_at         TIMESTAMPTZ,
  sent_at            TIMESTAMPTZ,
  recipient_count    INTEGER NOT NULL DEFAULT 0,
  sent_count         INTEGER NOT NULL DEFAULT 0,
  failed_count       INTEGER NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status <> 'scheduled' OR scheduled_for IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_forest_health_newsletters_due
  ON forest_health_newsletters (scheduled_for) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS forest_health_newsletter_deliveries (
  id             BIGSERIAL PRIMARY KEY,
  newsletter_id  UUID NOT NULL REFERENCES forest_health_newsletters (id) ON DELETE CASCADE,
  wallet         TEXT NOT NULL,
  email          TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts       INTEGER NOT NULL DEFAULT 0,
  last_error     TEXT,
  claimed_at     TIMESTAMPTZ,
  sent_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (newsletter_id, wallet)
);

CREATE INDEX IF NOT EXISTS idx_forest_health_deliveries_queue
  ON forest_health_newsletter_deliveries (newsletter_id, status, id);

COMMIT;
