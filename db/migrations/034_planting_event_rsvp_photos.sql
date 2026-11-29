-- Planting-event listing, RSVP confirmation, and post-event photos.
--
-- 1. Events list a volunteer capacity and attendee requirements alongside the
--    existing date/location/briefing fields.
-- 2. RSVPs record when the automated confirmation email was delivered.
-- 3. Organisers upload post-event photos, tracked per event.

ALTER TABLE planting_events
  ADD COLUMN capacity integer NOT NULL DEFAULT 40 CHECK (capacity > 0),
  ADD COLUMN requirements text NOT NULL
    DEFAULT 'Bring water, gloves, and sturdy shoes. Follow the safety briefing from your coordinator on site.'
    CHECK (length(requirements) BETWEEN 1 AND 2000);

ALTER TABLE planting_event_volunteers
  ADD COLUMN confirmation_sent_at timestamptz;

CREATE TABLE planting_event_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES planting_events(id) ON DELETE CASCADE,
  uploader_wallet text NOT NULL,
  storage_ref text NOT NULL,
  caption text CHECK (caption IS NULL OR length(caption) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, storage_ref)
);
CREATE INDEX planting_event_photos_event_idx
  ON planting_event_photos(event_id, created_at DESC, id);

-- These tables are accessed only through the server's authenticated API/worker.
REVOKE ALL ON planting_event_photos FROM PUBLIC;
