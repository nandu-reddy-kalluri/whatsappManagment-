-- ============================================================
-- Migration 064: Persistent WhatsApp Inbound Idempotency & Lease Engine
-- Phase 6 — Official WhatsApp Integration (Plan 06-02)
--
-- Key Capabilities:
-- 1. Persistent Inbound Idempotency:
--    - whatsapp_inbound_idempotency table with compound unique constraint (account_id, wamid).
--    - Status lifecycle: PROCESSING, COMPLETED, FAILED_RETRYABLE, FAILED_FATAL.
-- 2. Concurrency & Fencing Guarantees:
--    - Monotonically increasing fencing_token prevents split-brain writes from delayed workers.
--    - 60s lease timeout with automatic recovery of crashed/abandoned workers.
--    - Atomic claim RPC (claim_whatsapp_inbound_lease).
--    - Lease heartbeat/extension RPC (renew_whatsapp_inbound_lease).
--    - Finalization RPCs (complete_whatsapp_inbound_lease, fail_whatsapp_inbound_lease).
-- 3. Tenant Isolation & Multi-Tenant RLS:
--    - Row-level security scoped to account members and service role.
--
-- Purely additive — preserves all structures from migrations 001 through 063.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.whatsapp_inbound_idempotency (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  wamid            text NOT NULL,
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
  CONSTRAINT uq_whatsapp_inbound_account_wamid UNIQUE (account_id, wamid)
);

-- Partial index for fast identification of abandoned/stale leases
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbound_idempotency_stale
  ON public.whatsapp_inbound_idempotency(status, lease_expires_at)
  WHERE status = 'PROCESSING';

-- Index for conversation correlation
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbound_idempotency_account_conv
  ON public.whatsapp_inbound_idempotency(account_id, conversation_id);

-- RLS Enforcement
ALTER TABLE public.whatsapp_inbound_idempotency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_inbound_idempotency_select ON public.whatsapp_inbound_idempotency;
CREATE POLICY whatsapp_inbound_idempotency_select ON public.whatsapp_inbound_idempotency FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS whatsapp_inbound_idempotency_service_all ON public.whatsapp_inbound_idempotency;
CREATE POLICY whatsapp_inbound_idempotency_service_all ON public.whatsapp_inbound_idempotency FOR ALL
  USING (is_account_member(account_id, 'admin'));

-- Trigger for updated_at
CREATE OR REPLACE FUNCTION public.update_whatsapp_inbound_idempotency_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS whatsapp_inbound_idempotency_updated_at ON public.whatsapp_inbound_idempotency;
CREATE TRIGGER whatsapp_inbound_idempotency_updated_at
  BEFORE UPDATE ON public.whatsapp_inbound_idempotency
  FOR EACH ROW
  EXECUTE FUNCTION public.update_whatsapp_inbound_idempotency_updated_at();

-- ============================================================
-- Atomic Inbound Lease Claim RPC
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_whatsapp_inbound_lease(
  p_account_id uuid,
  p_wamid text,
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
  INSERT INTO public.whatsapp_inbound_idempotency (
    account_id,
    wamid,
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
    p_wamid,
    'PROCESSING',
    p_lease_holder,
    v_expires,
    1,
    1,
    p_conversation_id,
    v_now,
    v_now
  )
  ON CONFLICT (account_id, wamid) DO NOTHING
  RETURNING whatsapp_inbound_idempotency.status, whatsapp_inbound_idempotency.fencing_token, whatsapp_inbound_idempotency.attempt_count
  INTO v_rec;

  IF FOUND THEN
    RETURN QUERY SELECT true, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
    RETURN;
  END IF;

  -- 2. Concurrency conflict: row exists, lock row FOR UPDATE
  SELECT * INTO v_rec
  FROM public.whatsapp_inbound_idempotency
  WHERE account_id = p_account_id AND wamid = p_wamid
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

  -- Fatal failure (poison pill / invalid payload), do not retry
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
    UPDATE public.whatsapp_inbound_idempotency
    SET status = 'FAILED_FATAL',
        error_reason = COALESCE(v_rec.error_reason, 'Max retry attempts exceeded'),
        updated_at = v_now
    WHERE account_id = p_account_id AND wamid = p_wamid;

    RETURN QUERY SELECT false, 'FAILED_FATAL'::text, v_rec.fencing_token, v_rec.attempt_count, 'Max retry attempts exceeded'::text;
    RETURN;
  END IF;

  -- Reclaim lease (expired lease or retryable failure)
  UPDATE public.whatsapp_inbound_idempotency
  SET status = 'PROCESSING',
      lease_holder = p_lease_holder,
      lease_expires_at = v_expires,
      fencing_token = v_rec.fencing_token + 1,
      attempt_count = v_rec.attempt_count + 1,
      conversation_id = COALESCE(p_conversation_id, v_rec.conversation_id),
      error_reason = NULL,
      updated_at = v_now
  WHERE account_id = p_account_id AND wamid = p_wamid
  RETURNING whatsapp_inbound_idempotency.status, whatsapp_inbound_idempotency.fencing_token, whatsapp_inbound_idempotency.attempt_count
  INTO v_rec;

  RETURN QUERY SELECT true, 'PROCESSING'::text, v_rec.fencing_token, v_rec.attempt_count, NULL::text;
END;
$$;

-- ============================================================
-- Complete Inbound Lease RPC
-- ============================================================
CREATE OR REPLACE FUNCTION public.complete_whatsapp_inbound_lease(
  p_account_id uuid,
  p_wamid text,
  p_fencing_token bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.whatsapp_inbound_idempotency
  SET status = 'COMPLETED',
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND wamid = p_wamid
    AND fencing_token = p_fencing_token;

  RETURN FOUND;
END;
$$;

-- ============================================================
-- Fail Inbound Lease RPC (Retryable or Fatal)
-- ============================================================
CREATE OR REPLACE FUNCTION public.fail_whatsapp_inbound_lease(
  p_account_id uuid,
  p_wamid text,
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
  UPDATE public.whatsapp_inbound_idempotency
  SET status = v_new_status,
      error_reason = p_error_reason,
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND wamid = p_wamid
    AND fencing_token = p_fencing_token;

  RETURN FOUND;
END;
$$;

-- ============================================================
-- Renew Inbound Lease RPC (Heartbeat for long-running AI turns)
-- ============================================================
CREATE OR REPLACE FUNCTION public.renew_whatsapp_inbound_lease(
  p_account_id uuid,
  p_wamid text,
  p_fencing_token bigint,
  p_extend_seconds integer DEFAULT 30
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.whatsapp_inbound_idempotency
  SET lease_expires_at = clock_timestamp() + (p_extend_seconds || ' seconds')::interval,
      updated_at = clock_timestamp()
  WHERE account_id = p_account_id
    AND wamid = p_wamid
    AND fencing_token = p_fencing_token
    AND status = 'PROCESSING';

  RETURN FOUND;
END;
$$;

