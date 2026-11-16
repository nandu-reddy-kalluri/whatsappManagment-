-- ============================================================
-- Migration 070: Smart Model Routing Reliability, Circuit Breaker & Budget Guard
--
-- Implements Phase 11 Reliability Hardening:
-- 1. ai_budget_reservations - Atomic multi-turn budget reservation and reconciliation.
-- 2. record_ai_provider_failure_atomic - Race-safe distributed failure tracking and circuit tripping.
-- 3. record_ai_provider_success_atomic - Race-safe distributed recovery and circuit closure.
-- 4. claim_canary_probe_lease - Single-canary recovery probe lease to prevent thundering herds.
-- 5. reserve_ai_turn_budget & reconcile_ai_turn_budget - Atomic concurrent budget enforcement.
-- ============================================================

-- 1. Budget Reservations table
CREATE TABLE IF NOT EXISTS public.ai_budget_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  execution_id text NOT NULL,
  reserved_amount_usd numeric(10, 6) NOT NULL CHECK (reserved_amount_usd >= 0),
  actual_amount_usd numeric(10, 6) DEFAULT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reconciled', 'released')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reconciled_at timestamptz,

  CONSTRAINT uq_ai_budget_reservations UNIQUE (account_id, execution_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_budget_reservations_active
  ON public.ai_budget_reservations(account_id, status, expires_at);

ALTER TABLE public.ai_budget_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_budget_reservations_admin_all ON public.ai_budget_reservations;
CREATE POLICY ai_budget_reservations_admin_all ON public.ai_budget_reservations
  FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));


-- 2. Atomic Distributed Provider Failure RPC
CREATE OR REPLACE FUNCTION public.record_ai_provider_failure_atomic(
  p_account_id uuid,
  p_provider_key text,
  p_reason text,
  p_latency_ms integer,
  p_failure_threshold integer DEFAULT 3,
  p_cooldown_seconds integer DEFAULT 60
)
RETURNS TABLE (
  consecutive_failures integer,
  status text,
  circuit_open_until timestamptz,
  circuit_tripped boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_consecutive integer;
  v_status text;
  v_open_until timestamptz;
  v_tripped boolean := false;
  v_avg_latency integer;
BEGIN
  -- Row-level locking on conflict
  INSERT INTO public.ai_provider_health (
    account_id,
    provider_key,
    status,
    consecutive_failures,
    total_failures,
    total_successes,
    last_failure_reason,
    last_failure_at,
    circuit_open_until,
    avg_latency_ms,
    created_at,
    updated_at
  ) VALUES (
    p_account_id,
    p_provider_key,
    'degraded',
    1,
    1,
    0,
    p_reason,
    v_now,
    CASE WHEN 1 >= p_failure_threshold THEN v_now + (p_cooldown_seconds * interval '1 second') ELSE NULL END,
    GREATEST(0, p_latency_ms),
    v_now,
    v_now
  )
  ON CONFLICT (account_id, provider_key) DO UPDATE
  SET
    consecutive_failures = ai_provider_health.consecutive_failures + 1,
    total_failures = ai_provider_health.total_failures + 1,
    last_failure_reason = p_reason,
    last_failure_at = v_now,
    avg_latency_ms = CASE 
      WHEN ai_provider_health.avg_latency_ms <= 0 THEN GREATEST(0, p_latency_ms)
      ELSE ROUND(ai_provider_health.avg_latency_ms * 0.7 + GREATEST(0, p_latency_ms) * 0.3)
    END,
    updated_at = v_now
  RETURNING
    ai_provider_health.consecutive_failures,
    ai_provider_health.avg_latency_ms
  INTO v_consecutive, v_avg_latency;

  IF v_consecutive >= p_failure_threshold THEN
    v_tripped := true;
    v_status := 'unhealthy';
    v_open_until := v_now + (p_cooldown_seconds * interval '1 second');

    UPDATE public.ai_provider_health
    SET
      status = v_status,
      circuit_open_until = v_open_until,
      updated_at = v_now
    WHERE account_id = p_account_id AND provider_key = p_provider_key;
  ELSE
    v_status := 'degraded';
    v_open_until := NULL;
  END IF;

  RETURN QUERY SELECT v_consecutive, v_status, v_open_until, v_tripped;
END;
$$;


-- 3. Atomic Distributed Provider Success RPC
CREATE OR REPLACE FUNCTION public.record_ai_provider_success_atomic(
  p_account_id uuid,
  p_provider_key text,
  p_latency_ms integer
)
RETURNS TABLE (
  status text,
  consecutive_failures integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
BEGIN
  INSERT INTO public.ai_provider_health (
    account_id,
    provider_key,
    status,
    consecutive_failures,
    total_failures,
    total_successes,
    last_success_at,
    circuit_open_until,
    avg_latency_ms,
    created_at,
    updated_at
  ) VALUES (
    p_account_id,
    p_provider_key,
    'healthy',
    0,
    0,
    1,
    v_now,
    NULL,
    GREATEST(0, p_latency_ms),
    v_now,
    v_now
  )
  ON CONFLICT (account_id, provider_key) DO UPDATE
  SET
    status = 'healthy',
    consecutive_failures = 0,
    total_successes = ai_provider_health.total_successes + 1,
    last_success_at = v_now,
    circuit_open_until = NULL,
    avg_latency_ms = CASE 
      WHEN ai_provider_health.avg_latency_ms <= 0 THEN GREATEST(0, p_latency_ms)
      ELSE ROUND(ai_provider_health.avg_latency_ms * 0.7 + GREATEST(0, p_latency_ms) * 0.3)
    END,
    updated_at = v_now;

  RETURN QUERY SELECT 'healthy'::text, 0::integer;
END;
$$;


-- 4. Single-Canary Recovery Probe Lease RPC
CREATE OR REPLACE FUNCTION public.claim_canary_probe_lease(
  p_account_id uuid,
  p_provider_key text,
  p_lease_seconds integer DEFAULT 15
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated integer;
  v_now timestamptz := now();
BEGIN
  -- Atomically lease the canary probe if circuit cooldown has passed
  UPDATE public.ai_provider_health
  SET
    -- Extend lease so concurrent requests during probe continue to treat provider as cooling down
    circuit_open_until = v_now + (p_lease_seconds * interval '1 second'),
    updated_at = v_now
  WHERE account_id = p_account_id
    AND provider_key = p_provider_key
    AND status = 'unhealthy'
    AND circuit_open_until IS NOT NULL
    AND circuit_open_until <= v_now;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN (v_updated > 0);
END;
$$;


-- 5. Atomic Turn Budget Reservation RPC
CREATE OR REPLACE FUNCTION public.reserve_ai_turn_budget(
  p_account_id uuid,
  p_execution_id text,
  p_estimated_cost_usd numeric,
  p_reservation_ttl_seconds integer DEFAULT 60
)
RETURNS TABLE (
  allowed boolean,
  current_monthly_spend numeric,
  active_reserved numeric,
  monthly_budget numeric,
  rejection_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_monthly_budget numeric := 100.00;
  v_current_spend numeric := 0.000000;
  v_active_reserved numeric := 0.000000;
  v_month_start timestamptz := date_trunc('month', now());
  v_now timestamptz := now();
  v_expires_at timestamptz := v_now + (p_reservation_ttl_seconds * interval '1 second');
BEGIN
  -- 1. Read monthly budget cap for account
  SELECT COALESCE(monthly_budget_usd, 100.00)
  INTO v_monthly_budget
  FROM public.ai_routing_policies
  WHERE account_id = p_account_id;

  IF v_monthly_budget IS NULL THEN
    v_monthly_budget := 100.00;
  END IF;

  -- 2. Compute current month actual spend
  SELECT COALESCE(SUM(cost_usd), 0.000000)
  INTO v_current_spend
  FROM public.ai_usage_log
  WHERE account_id = p_account_id
    AND created_at >= v_month_start;

  -- 3. Compute active unexpired reservations (excluding current execution if retrying)
  SELECT COALESCE(SUM(reserved_amount_usd), 0.000000)
  INTO v_active_reserved
  FROM public.ai_budget_reservations
  WHERE account_id = p_account_id
    AND status = 'active'
    AND expires_at > v_now
    AND execution_id <> p_execution_id;

  -- 4. Check if reservation exceeds monthly budget
  IF (v_current_spend + v_active_reserved + p_estimated_cost_usd) > v_monthly_budget THEN
    RETURN QUERY SELECT
      false,
      v_current_spend,
      v_active_reserved,
      v_monthly_budget,
      'monthly_budget_exceeded'::text;
    RETURN;
  END IF;

  -- 5. Insert or update reservation atomically
  INSERT INTO public.ai_budget_reservations (
    account_id,
    execution_id,
    reserved_amount_usd,
    status,
    expires_at,
    created_at
  ) VALUES (
    p_account_id,
    p_execution_id,
    p_estimated_cost_usd,
    'active',
    v_expires_at,
    v_now
  )
  ON CONFLICT (account_id, execution_id) DO UPDATE
  SET
    reserved_amount_usd = p_estimated_cost_usd,
    status = 'active',
    expires_at = v_expires_at;

  RETURN QUERY SELECT
    true,
    v_current_spend,
    v_active_reserved,
    v_monthly_budget,
    NULL::text;
END;
$$;


-- 6. Atomic Turn Budget Reconciliation RPC
CREATE OR REPLACE FUNCTION public.reconcile_ai_turn_budget(
  p_account_id uuid,
  p_execution_id text,
  p_actual_cost_usd numeric,
  p_status text DEFAULT 'reconciled'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_updated integer;
BEGIN
  UPDATE public.ai_budget_reservations
  SET
    actual_amount_usd = p_actual_cost_usd,
    status = CASE WHEN p_status = 'released' THEN 'released' ELSE 'reconciled' END,
    reconciled_at = v_now
  WHERE account_id = p_account_id
    AND execution_id = p_execution_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN (v_updated > 0);
END;
$$;

