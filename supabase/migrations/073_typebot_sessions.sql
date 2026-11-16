-- Migration: 073_typebot_sessions.sql
-- Wave 4: Typebot WhatsApp Cloud API & Omnichannel Runtime Ingress Adapter
-- Persistent conversational session storage for Typebot execution over WhatsApp, Telegram, and Baileys.

CREATE TABLE IF NOT EXISTS typebot_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  typebot_id TEXT NOT NULL,
  public_id TEXT,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'telegram', 'baileys')),
  runtime_mode TEXT NOT NULL DEFAULT 'viewer' CHECK (runtime_mode IN ('viewer', 'in_process')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'waiting_input', 'completed', 'failed', 'expired')),
  
  current_group_id TEXT,
  current_block_id TEXT,
  waiting_for_input_block JSONB,
  
  variables JSONB NOT NULL DEFAULT '{}'::jsonb,
  visited_edge_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_prompt_message_id TEXT,
  last_inbound_message_id TEXT,
  viewer_session_id TEXT,
  
  step_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '4 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Partial unique index: Exactly one active or waiting Typebot session per contact per account
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_typebot_session_per_contact
  ON typebot_sessions (account_id, contact_id)
  WHERE status IN ('active', 'waiting_input');

-- Index for expiration cleanup and timeout resolution
CREATE INDEX IF NOT EXISTS idx_typebot_sessions_expiry
  ON typebot_sessions (status, expires_at)
  WHERE status IN ('active', 'waiting_input');

-- Index for conversation thread lookups
CREATE INDEX IF NOT EXISTS idx_typebot_sessions_conversation
  ON typebot_sessions (conversation_id, account_id);

-- Foreign key lookup index on contact_id for cascading deletes
CREATE INDEX IF NOT EXISTS idx_typebot_sessions_contact_id
  ON typebot_sessions (contact_id);

-- Enable Row Level Security (RLS)
ALTER TABLE typebot_sessions ENABLE ROW LEVEL SECURITY;

-- Policy: Viewer+ role can select sessions in their own account
DROP POLICY IF EXISTS typebot_sessions_select ON typebot_sessions;
CREATE POLICY typebot_sessions_select
  ON typebot_sessions
  FOR SELECT
  USING (is_account_member(account_id));

-- Policy: Admin+ or Agent can mutate sessions in their own account
DROP POLICY IF EXISTS typebot_sessions_insert ON typebot_sessions;
CREATE POLICY typebot_sessions_insert
  ON typebot_sessions
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS typebot_sessions_update ON typebot_sessions;
CREATE POLICY typebot_sessions_update
  ON typebot_sessions
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS typebot_sessions_delete ON typebot_sessions;
CREATE POLICY typebot_sessions_delete
  ON typebot_sessions
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));
