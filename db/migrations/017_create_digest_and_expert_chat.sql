-- Migration: 017_create_digest_and_expert_chat.sql
-- Creates tables for notification events, experts, chat conversations, and chat messages.
-- email_digests is already created by 015_create_email_digests.sql.

CREATE TABLE IF NOT EXISTS notification_events (
  id            SERIAL PRIMARY KEY,
  sponsor_id    TEXT NOT NULL,
  event_id      TEXT NOT NULL,
  title         TEXT NOT NULL,
  description   TEXT,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  url           TEXT,
  delivered_at  TIMESTAMP(3),
  created_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT notification_events_sponsor_event_key UNIQUE (sponsor_id, event_id)
);

CREATE INDEX IF NOT EXISTS notification_events_sponsor_id_idx
  ON notification_events (sponsor_id);

CREATE INDEX IF NOT EXISTS notification_events_delivered_at_idx
  ON notification_events (delivered_at);

CREATE INDEX IF NOT EXISTS notification_events_sponsor_id_delivered_at_idx
  ON notification_events (sponsor_id, delivered_at);

CREATE TABLE IF NOT EXISTS experts (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(255) NOT NULL,
  email         VARCHAR(255) NOT NULL,
  bio           TEXT,
  specialties   TEXT[] NOT NULL DEFAULT '{}',
  is_available  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT experts_email_key UNIQUE (email)
);

CREATE INDEX IF NOT EXISTS experts_is_available_idx
  ON experts (is_available);

CREATE TABLE IF NOT EXISTS chat_conversations (
  id          SERIAL PRIMARY KEY,
  farmer_id   TEXT NOT NULL,
  expert_id   INTEGER REFERENCES experts(id) ON DELETE SET NULL,
  topic       VARCHAR(64) NOT NULL DEFAULT 'general',
  status      VARCHAR(32) NOT NULL DEFAULT 'open',
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at   TIMESTAMP(3),
  CONSTRAINT chat_conversations_topic_check
    CHECK (topic IN ('general', 'carbon_farming', 'soil_health', 'certification', 'market_prices')),
  CONSTRAINT chat_conversations_status_check
    CHECK (status IN ('open', 'assigned', 'closed'))
);

CREATE INDEX IF NOT EXISTS chat_conversations_farmer_id_idx
  ON chat_conversations (farmer_id);

CREATE INDEX IF NOT EXISTS chat_conversations_expert_id_idx
  ON chat_conversations (expert_id);

CREATE INDEX IF NOT EXISTS chat_conversations_status_idx
  ON chat_conversations (status);

CREATE TABLE IF NOT EXISTS chat_messages (
  id               SERIAL PRIMARY KEY,
  conversation_id  INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  sender_type      VARCHAR(32) NOT NULL,
  sender_id        TEXT,
  content          TEXT NOT NULL,
  read_at          TIMESTAMP(3),
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chat_messages_sender_type_check
    CHECK (sender_type IN ('farmer', 'expert', 'system')),
  CONSTRAINT chat_messages_content_check
    CHECK (length(content) > 0)
);

CREATE INDEX IF NOT EXISTS chat_messages_conversation_id_idx
  ON chat_messages (conversation_id);

CREATE INDEX IF NOT EXISTS chat_messages_created_at_idx
  ON chat_messages (created_at);

CREATE INDEX IF NOT EXISTS chat_messages_conversation_id_created_at_idx
  ON chat_messages (conversation_id, created_at);
