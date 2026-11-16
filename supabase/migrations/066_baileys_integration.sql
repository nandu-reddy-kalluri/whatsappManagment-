-- ============================================================
-- Migration 066: Baileys WhatsApp Web Integration, Sessions & Idempotency
-- Phase 8 — Baileys Experimental Integration (Plan 08-01, BAIL-01, BAIL-02)
--
-- Key Capabilities:
-- 1. baileys_sessions table:
--    - Per-account Baileys multi-device connection session.
--    - Encrypted auth_credentials (AES-256-GCM).
--    - Ephemeral QR pairing string (qr_code) & connection status.
--    - Explicit risk acknowledgment gating (risk_acknowledged, timestamp, user).
-- 2. Contacts & Conversations Channel Extension:
--    - contacts.baileys_jid for WhatsApp Web JID identities (e.g. 123456789@s.whatsapp.net).
--    - conversations.channel ('whatsapp', 'telegram', 'baileys') routing check constraint.
-- 3. baileys_inbound_idempotency table:
--    - Atomic deduplication on (account_id, message_id).
--    - 4-state lifecycle (PROCESSING, COMPLETED, FAILED_RETRYABLE, FAILED_FATAL).
--    - Monotonic fencing tokens and crash-recovery lease management.
-- 4. Multi-Tenant RLS & Security:
--    - Strictly isolated to account members and admins.
--
-- Purely additive — preserves all structures from migrations 001 through 065.
-- ============================================================

-- 1. Baileys Sessions Table
CREATE TABLE IF NOT EXISTS public.baileys_sessions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  session_name          text NOT NULL DEFAULT 'default',
  auth_credentials      text,
  qr_code               text,
  status                text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected', 'qr_ready', 'connecting', 'connected', 'error')),
  phone_number          text,
  jid                   text,
  risk_acknowledged     boolean NOT NULL DEFAULT false,
  risk_acknowledged_at  timestamptz,
  risk_acknowledged_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  last_connected_at     timestamptz,
  last_heartbeat_at     timestamptz DEFAULT now(),
  error_message         text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_baileys_sessions_account_name UNIQUE (account_id, session_name)
);

CREATE INDEX IF NOT EXISTS idx_baileys_sessions_account ON public.baileys_sessions(account_id);
CREATE INDEX IF NOT EXISTS idx_baileys_sessions_status ON public.baileys_sessions(status);

ALTER TABLE public.baileys_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS baileys_sessions_select ON public.baileys_sessions;
CREATE POLICY baileys_sessions_select ON public.baileys_sessions FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS baileys_sessions_all ON public.baileys_sessions;
CREATE POLICY baileys_sessions_all ON public.baileys_sessions FOR ALL
  USING (is_account_member(account_id, 'admin'));

-- Trigger for baileys_sessions updated_at
CREATE OR REPLACE FUNCTION public.update_baileys_sessions_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS baileys_sessions_updated_at ON public.baileys_sessions;
CREATE TRIGGER baileys_sessions_updated_at
  BEFORE UPDATE ON public.baileys_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.update_baileys_sessions_updated_at();

-- 2. Extend Contacts with Baileys JID Identity
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS baileys_jid text;

COMMENT ON COLUMN public.contacts.baileys_jid IS
  'WhatsApp Web Baileys JID (e.g. 15551234567@s.whatsapp.net). Stable identifier for Baileys contact.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_baileys_jid
  ON public.contacts (account_id, baileys_jid)
  WHERE baileys_jid IS NOT NULL;

-- 3. Extend Conversations Channel Check Constraint to include 'baileys'
ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_channel_check;

ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('whatsapp', 'telegram', 'baileys'));

-- 4. Baileys Inbound Idempotency Table
CREATE TABLE IF NOT EXISTS public.baileys_inbound_idempotency (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  message_id       text NOT NULL,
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
  CONSTRAINT uq_baileys_inbound_account_msg UNIQUE (account_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_baileys_inbound_idempotency_stale
  ON public.baileys_inbound_idempotency (status, lease_expires_at)
  WHERE status = 'PROCESSING';

CREATE INDEX IF NOT EXISTS idx_baileys_inbound_idempotency_account_conv
  ON public.baileys_inbound_idempotency (account_id, conversation_id);

ALTER TABLE public.baileys_inbound_idempotency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS baileys_inbound_idempotency_select ON public.baileys_inbound_idempotency;
CREATE POLICY baileys_inbound_idempotency_select ON public.baileys_inbound_idempotency FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS baileys_inbound_idempotency_service_all ON public.baileys_inbound_idempotency;
CREATE POLICY baileys_inbound_idempotency_service_all ON public.baileys_inbound_idempotency FOR ALL
  USING (is_account_member(account_id, 'admin'));

-- Trigger for baileys_inbound_idempotency updated_at
CREATE OR REPLACE FUNCTION public.update_baileys_inbound_idempotency_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS baileys_inbound_idempotency_updated_at ON public.baileys_inbound_idempotency;
CREATE TRIGGER baileys_inbound_idempotency_updated_at
  BEFORE UPDATE ON public.baileys_inbound_idempotency
  FOR EACH ROW
  EXECUTE FUNCTION public.update_baileys_inbound_idempotency_updated_at();

-- 5. Atomic Baileys Inbound Lease Claim RPC
CREATE OR REPLACE FUNCTION public.claim_baileys_inbound_lease(
  p_account_id uuid,
  p_message_id text,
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
  -- 1. Try to claim as a completely new incoming message
  INSERT INTO public.baileys_inbound_idempotency (
    account_id,
    message_id,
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
    p_message_id,
    'PROCESSING',
    p_lease_holder,
    v_expires,
    1,
    1,
    p_conversation_id,
    v_now,
    v_now
  )
  ON CONFLICT (account_id, message_id) DO NOTHING
  RETURNING baileys_inbound_idempotency.status, baileys_inbound_idempotency.fencing_token, baileys_inbound_idempotency.attempt_count
  INTO v_rec;

  IF FOUND THEN
    RETURN QUERY SELECT true, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
    RETURN;
  END IF;

  -- 2. Concurrency conflict: row exists, lock row FOR UPDATE
  SELECT * INTO v_rec
  FROM public.baileys_inbound_idempotency
  WHERE account_id = p_account_id AND message_id = p_message_id
  FOR UPDATE;

  -- If completed or fatally failed, reject duplicate
  IF v_rec.status IN ('COMPLETED', 'FAILED_FATAL') THEN
    RETURN QUERY SELECT false, v_rec.status, v_rec.fencing_token, v_rec.attempt_count, v_rec.error_reason;
    RETURN;
  END IF;

  -- If processing but lease still active, reject concurrent attempt
  IF v_rec.status = 'PROCESSING' AND v_rec.lease_expires_at > v_now THEN
    RETURN QUERY SELECT false, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, 'In-flight lease active'::text;
    RETURN;
  END IF;

  -- If retryable failure or expired lease, check attempt threshold
  IF v_rec.attempt_count >= v_rec.max_attempts THEN
    UPDATE public.baileys_inbound_idempotency
    SET status = 'FAILED_FATAL',
        error_reason = COALESCE(v_rec.error_reason, 'Max attempts exceeded'),
        updated_at = v_now
    WHERE account_id = p_account_id AND message_id = p_message_id;

    RETURN QUERY SELECT false, 'FAILED_FATAL'::text, v_rec.fencing_token, v_rec.attempt_count, 'Max attempts exceeded'::text;
    RETURN;
  END IF;

  -- Re-claim expired or retryable lease
  UPDATE public.baileys_inbound_idempotency
  SET status = 'PROCESSING',
      lease_holder = p_lease_holder,
      lease_expires_at = v_expires,
      fencing_token = v_rec.fencing_token + 1,
      attempt_count = v_rec.attempt_count + 1,
      conversation_id = COALESCE(p_conversation_id, v_rec.conversation_id),
      updated_at = v_now
  WHERE account_id = p_account_id AND message_id = p_message_id
  RETURNING baileys_inbound_idempotency.fencing_token, baileys_inbound_idempotency.attempt_count
  INTO v_rec;

  RETURN QUERY SELECT true, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
END;
$$;

-- 6. Atomic Baileys Inbound Lease Complete RPC
CREATE OR REPLACE FUNCTION public.complete_baileys_inbound_lease(
  p_account_id uuid,
  p_message_id text,
  p_fencing_token bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE public.baileys_inbound_idempotency
  SET status = 'COMPLETED',
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND message_id = p_message_id
    AND fencing_token = p_fencing_token
    AND status = 'PROCESSING';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- 7. Atomic Baileys Inbound Lease Renew RPC
CREATE OR REPLACE FUNCTION public.renew_baileys_inbound_lease(
  p_account_id uuid,
  p_message_id text,
  p_fencing_token bigint,
  p_lease_seconds integer DEFAULT 60
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE public.baileys_inbound_idempotency
  SET lease_expires_at = clock_timestamp() + (p_lease_seconds || ' seconds')::interval,
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND message_id = p_message_id
    AND fencing_token = p_fencing_token
    AND status = 'PROCESSING';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- 8. Atomic Baileys Inbound Lease Fail RPC
CREATE OR REPLACE FUNCTION public.fail_baileys_inbound_lease(
  p_account_id uuid,
  p_message_id text,
  p_fencing_token bigint,
  p_retryable boolean DEFAULT true,
  p_error_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_target_status text := CASE WHEN p_retryable THEN 'FAILED_RETRYABLE' ELSE 'FAILED_FATAL' END;
  v_updated integer;
BEGIN
  UPDATE public.baileys_inbound_idempotency
  SET status = v_target_status,
      error_reason = p_error_reason,
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND message_id = p_message_id
    AND fencing_token = p_fencing_token
    AND status = 'PROCESSING';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- 9. Explicit RPC Grants (Restricts anonymous postgREST execution)
REVOKE EXECUTE ON FUNCTION public.claim_baileys_inbound_lease FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_baileys_inbound_lease TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.complete_baileys_inbound_lease FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_baileys_inbound_lease TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.renew_baileys_inbound_lease FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.renew_baileys_inbound_lease TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.fail_baileys_inbound_lease FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_baileys_inbound_lease TO authenticated, service_role;


