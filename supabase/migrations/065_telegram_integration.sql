-- ============================================================
-- Migration 065: Telegram Bot API Integration, Config & Idempotency
-- Phase 7 — Telegram Bot Integration (Plan 07-01, TG-01, TG-02)
--
-- Key Capabilities:
-- 1. telegram_config table:
--    - Per-account Telegram bot connection with AES-256-GCM encrypted bot_token.
--    - Stores bot metadata (bot_username, bot_id), status, and secret_token.
-- 2. Contacts & Conversations Channel Extension:
--    - contacts.telegram_user_id and contacts.telegram_username for Telegram identities.
--    - conversations.channel ('whatsapp', 'telegram', 'baileys') routing column.
-- 3. telegram_inbound_idempotency table:
--    - Atomic deduplication on (account_id, update_id).
--    - 4-state lifecycle (PROCESSING, COMPLETED, FAILED_RETRYABLE, FAILED_FATAL).
--    - Monotonic fencing tokens and crash-recovery lease management.
-- 4. Multi-Tenant RLS & Security:
--    - Strictly isolated to account members and admins.
--
-- Purely additive — preserves all structures from migrations 001 through 064.
-- ============================================================

-- 1. Telegram Bot Config Table
CREATE TABLE IF NOT EXISTS public.telegram_config (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  bot_token    text NOT NULL,
  bot_username text,
  bot_id       bigint,
  secret_token text NOT NULL,
  status       text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'error')),
  webhook_url  text,
  last_error   text,
  connected_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_telegram_config_account UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS idx_telegram_config_account ON public.telegram_config(account_id);

ALTER TABLE public.telegram_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS telegram_config_select ON public.telegram_config;
CREATE POLICY telegram_config_select ON public.telegram_config FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS telegram_config_all ON public.telegram_config;
CREATE POLICY telegram_config_all ON public.telegram_config FOR ALL
  USING (is_account_member(account_id, 'admin'));

-- Trigger for telegram_config updated_at
CREATE OR REPLACE FUNCTION public.update_telegram_config_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS telegram_config_updated_at ON public.telegram_config;
CREATE TRIGGER telegram_config_updated_at
  BEFORE UPDATE ON public.telegram_config
  FOR EACH ROW
  EXECUTE FUNCTION public.update_telegram_config_updated_at();

-- 2. Extend Contacts with Telegram Identity
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS telegram_user_id bigint,
  ADD COLUMN IF NOT EXISTS telegram_username text;

COMMENT ON COLUMN public.contacts.telegram_user_id IS
  'Telegram User ID (e.g. 123456789). Stable numerical identifier for Telegram sender.';
COMMENT ON COLUMN public.contacts.telegram_username IS
  'Telegram @username without leading symbol. Display and lookup reference.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_telegram_user_id
  ON public.contacts (account_id, telegram_user_id)
  WHERE telegram_user_id IS NOT NULL;

-- 3. Extend Conversations with Channel Routing
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'whatsapp';

CREATE INDEX IF NOT EXISTS idx_conversations_account_channel
  ON public.conversations (account_id, channel);

-- 4. Telegram Inbound Idempotency Table
CREATE TABLE IF NOT EXISTS public.telegram_inbound_idempotency (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  update_id        bigint NOT NULL,
  status           text NOT NULL CHECK (status IN ('PROCESSING', 'COMPLETED', 'FAILED_RETRYABLE', 'FAILED_FATAL')),
  lease_holder     text NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  fencing_token    bigint NOT NULL DEFAULT 1,
  attempt_count    integer NOT NULL DEFAULT 1,
  max_attempts     integer NOT NULL DEFAULT 3,
  conversation_id  uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  error_reason     text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_telegram_inbound_account_update UNIQUE (account_id, update_id)
);

CREATE INDEX IF NOT EXISTS idx_telegram_inbound_idempotency_stale
  ON public.telegram_inbound_idempotency (status, lease_expires_at)
  WHERE status = 'PROCESSING';

CREATE INDEX IF NOT EXISTS idx_telegram_inbound_idempotency_account_conv
  ON public.telegram_inbound_idempotency (account_id, conversation_id);

ALTER TABLE public.telegram_inbound_idempotency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS telegram_inbound_idempotency_select ON public.telegram_inbound_idempotency;
CREATE POLICY telegram_inbound_idempotency_select ON public.telegram_inbound_idempotency FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS telegram_inbound_idempotency_service_all ON public.telegram_inbound_idempotency;
CREATE POLICY telegram_inbound_idempotency_service_all ON public.telegram_inbound_idempotency FOR ALL
  USING (is_account_member(account_id, 'admin'));

-- Trigger for telegram_inbound_idempotency updated_at
CREATE OR REPLACE FUNCTION public.update_telegram_inbound_idempotency_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS telegram_inbound_idempotency_updated_at ON public.telegram_inbound_idempotency;
CREATE TRIGGER telegram_inbound_idempotency_updated_at
  BEFORE UPDATE ON public.telegram_inbound_idempotency
  FOR EACH ROW
  EXECUTE FUNCTION public.update_telegram_inbound_idempotency_updated_at();

-- 5. Atomic Telegram Inbound Lease Claim RPC
CREATE OR REPLACE FUNCTION public.claim_telegram_inbound_lease(
  p_account_id uuid,
  p_update_id bigint,
  p_lease_holder text,
  p_lease_seconds integer DEFAULT 60,
  p_conversation_id uuid DEFAULT NULL
)
RETURNS TABLE (
  claimed boolean,
  status text,
  fencing_token bigint,
  attempt_count integer,
  error_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec record;
  v_now timestamptz := clock_timestamp();
  v_expires timestamptz := clock_timestamp() + (p_lease_seconds || ' seconds')::interval;
BEGIN
  -- 1. Try to claim as a completely new incoming update
  INSERT INTO public.telegram_inbound_idempotency (
    account_id,
    update_id,
    status,
    lease_holder,
    lease_expires_at,
    fencing_token,
    attempt_count,
    conversation_id,
    created_at,
    updated_at
  )
  VALUES (
    p_account_id,
    p_update_id,
    'PROCESSING',
    p_lease_holder,
    v_expires,
    1,
    1,
    p_conversation_id,
    v_now,
    v_now
  )
  ON CONFLICT (account_id, update_id) DO NOTHING
  RETURNING telegram_inbound_idempotency.status, telegram_inbound_idempotency.fencing_token, telegram_inbound_idempotency.attempt_count
  INTO v_rec;

  IF FOUND THEN
    RETURN QUERY SELECT true, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
    RETURN;
  END IF;

  -- 2. Concurrency conflict: row exists, lock row FOR UPDATE
  SELECT * INTO v_rec
  FROM public.telegram_inbound_idempotency
  WHERE account_id = p_account_id AND update_id = p_update_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'UNKNOWN'::text, 0::bigint, 0::integer, 'Record not found'::text;
    RETURN;
  END IF;

  -- Already successfully processed
  IF v_rec.status = 'COMPLETED' THEN
    RETURN QUERY SELECT false, 'COMPLETED'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
    RETURN;
  END IF;

  -- Fatal failure, do not retry
  IF v_rec.status = 'FAILED_FATAL' THEN
    RETURN QUERY SELECT false, 'FAILED_FATAL'::text, v_rec.fencing_token, v_rec.attempt_count, v_rec.error_reason;
    RETURN;
  END IF;

  -- Active lease held by another active worker
  IF v_rec.status = 'PROCESSING' AND v_rec.lease_expires_at > v_now THEN
    RETURN QUERY SELECT false, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, ('Active lease held by ' || v_rec.lease_holder)::text;
    RETURN;
  END IF;

  -- Check max retry attempts
  IF v_rec.attempt_count >= v_rec.max_attempts THEN
    UPDATE public.telegram_inbound_idempotency
    SET status = 'FAILED_FATAL',
        error_reason = COALESCE(v_rec.error_reason, 'Max retry attempts exceeded'),
        updated_at = v_now
    WHERE account_id = p_account_id AND update_id = p_update_id;

    RETURN QUERY SELECT false, 'FAILED_FATAL'::text, v_rec.fencing_token, v_rec.attempt_count, 'Max retry attempts exceeded'::text;
    RETURN;
  END IF;

  -- Reclaim lease (expired lease or retryable failure)
  UPDATE public.telegram_inbound_idempotency
  SET status = 'PROCESSING',
      lease_holder = p_lease_holder,
      lease_expires_at = v_expires,
      fencing_token = v_rec.fencing_token + 1,
      attempt_count = v_rec.attempt_count + 1,
      conversation_id = COALESCE(p_conversation_id, v_rec.conversation_id),
      error_reason = NULL,
      updated_at = v_now
  WHERE account_id = p_account_id AND update_id = p_update_id
  RETURNING telegram_inbound_idempotency.status, telegram_inbound_idempotency.fencing_token, telegram_inbound_idempotency.attempt_count
  INTO v_rec;

  RETURN QUERY SELECT true, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
END;
$$;

-- 6. Complete Telegram Inbound Lease RPC
CREATE OR REPLACE FUNCTION public.complete_telegram_inbound_lease(
  p_account_id uuid,
  p_update_id bigint,
  p_fencing_token bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.telegram_inbound_idempotency
  SET status = 'COMPLETED',
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND update_id = p_update_id
    AND fencing_token = p_fencing_token;

  RETURN FOUND;
END;
$$;

-- 7. Fail Telegram Inbound Lease RPC
CREATE OR REPLACE FUNCTION public.fail_telegram_inbound_lease(
  p_account_id uuid,
  p_update_id bigint,
  p_fencing_token bigint,
  p_is_retryable boolean,
  p_error_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new_status text := CASE WHEN p_is_retryable THEN 'FAILED_RETRYABLE' ELSE 'FAILED_FATAL' END;
BEGIN
  UPDATE public.telegram_inbound_idempotency
  SET status = v_new_status,
      error_reason = p_error_reason,
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND update_id = p_update_id
    AND fencing_token = p_fencing_token;

  RETURN FOUND;
END;
$$;

