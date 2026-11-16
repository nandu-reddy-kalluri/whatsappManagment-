-- ============================================================
-- Migration 071: Analytics, Monitoring, Event Ledger & Budget Alerts (Phase 12)
--
-- Implements Phase 12 Analytics Infrastructure:
-- 1. analytics_events: Unified event collection ledger across channels, AI turns,
--    messages, workflows, and agent handoffs with compound indexes and RLS.
-- 2. analytics_daily_metrics: Fast aggregated daily rollups for dashboard queries.
-- 3. analytics_budget_alerts: Alert tracking for monthly spend threshold breaches.
-- 4. record_analytics_event: Atomic RPC for non-blocking event ingestion.
-- ============================================================

-- 1. Analytics Events Table
CREATE TABLE IF NOT EXISTS public.analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  event_category text NOT NULL CHECK (event_category IN (
    'conversation',
    'message',
    'ai_request',
    'workflow',
    'channel',
    'agent',
    'system'
  )),
  event_type text NOT NULL,
  entity_id text,
  idempotency_key text,
  channel text CHECK (channel IN ('whatsapp', 'telegram', 'baileys', 'inbox', 'system')),
  actor_type text CHECK (actor_type IN ('customer', 'agent', 'bot', 'system')),
  actor_id text,
  duration_ms integer DEFAULT 0 CHECK (duration_ms >= 0),
  cost_usd numeric(10, 6) DEFAULT 0.000000 CHECK (cost_usd >= 0),
  token_count integer DEFAULT 0 CHECK (token_count >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_analytics_events_account_created
  ON public.analytics_events(account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_events_account_category
  ON public.analytics_events(account_id, event_category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_events_account_type
  ON public.analytics_events(account_id, event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_events_account_channel
  ON public.analytics_events(account_id, channel, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_analytics_events_account_idempotency
  ON public.analytics_events(account_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS analytics_events_admin_select ON public.analytics_events;
CREATE POLICY analytics_events_admin_select ON public.analytics_events
  FOR SELECT
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS analytics_events_admin_insert ON public.analytics_events;
CREATE POLICY analytics_events_admin_insert ON public.analytics_events
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));


-- 2. Daily Rollup Metrics Table
CREATE TABLE IF NOT EXISTS public.analytics_daily_metrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  channel text NOT NULL DEFAULT 'all',
  total_conversations integer NOT NULL DEFAULT 0 CHECK (total_conversations >= 0),
  new_conversations integer NOT NULL DEFAULT 0 CHECK (new_conversations >= 0),
  resolved_conversations integer NOT NULL DEFAULT 0 CHECK (resolved_conversations >= 0),
  inbound_messages integer NOT NULL DEFAULT 0 CHECK (inbound_messages >= 0),
  outbound_messages integer NOT NULL DEFAULT 0 CHECK (outbound_messages >= 0),
  ai_executions integer NOT NULL DEFAULT 0 CHECK (ai_executions >= 0),
  ai_cost_usd numeric(10, 6) NOT NULL DEFAULT 0.000000 CHECK (ai_cost_usd >= 0),
  ai_prompt_tokens bigint NOT NULL DEFAULT 0 CHECK (ai_prompt_tokens >= 0),
  ai_completion_tokens bigint NOT NULL DEFAULT 0 CHECK (ai_completion_tokens >= 0),
  avg_first_response_time_ms integer NOT NULL DEFAULT 0 CHECK (avg_first_response_time_ms >= 0),
  avg_resolution_time_ms integer NOT NULL DEFAULT 0 CHECK (avg_resolution_time_ms >= 0),
  handoff_count integer NOT NULL DEFAULT 0 CHECK (handoff_count >= 0),
  workflow_runs integer NOT NULL DEFAULT 0 CHECK (workflow_runs >= 0),
  workflow_failures integer NOT NULL DEFAULT 0 CHECK (workflow_failures >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_analytics_daily_metrics UNIQUE (account_id, metric_date, channel)
);

CREATE INDEX IF NOT EXISTS idx_analytics_daily_metrics_account_date
  ON public.analytics_daily_metrics(account_id, metric_date DESC);

ALTER TABLE public.analytics_daily_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS analytics_daily_metrics_admin_select ON public.analytics_daily_metrics;
CREATE POLICY analytics_daily_metrics_admin_select ON public.analytics_daily_metrics
  FOR SELECT
  USING (is_account_member(account_id, 'admin'));


-- 3. Analytics Budget Alerts Table
CREATE TABLE IF NOT EXISTS public.analytics_budget_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  threshold_percent integer NOT NULL CHECK (threshold_percent IN (50, 80, 90, 100)),
  current_spend_usd numeric(10, 4) NOT NULL CHECK (current_spend_usd >= 0),
  budget_limit_usd numeric(10, 4) NOT NULL CHECK (budget_limit_usd > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'dismissed')),
  triggered_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_analytics_budget_alerts_account
  ON public.analytics_budget_alerts(account_id, status, triggered_at DESC);

ALTER TABLE public.analytics_budget_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS analytics_budget_alerts_admin_all ON public.analytics_budget_alerts;
CREATE POLICY analytics_budget_alerts_admin_all ON public.analytics_budget_alerts
  FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));


-- 4. Atomic Record Analytics Event RPC
CREATE OR REPLACE FUNCTION public.record_analytics_event(
  p_account_id uuid,
  p_event_category text,
  p_event_type text,
  p_entity_id text DEFAULT NULL,
  p_channel text DEFAULT NULL,
  p_actor_type text DEFAULT NULL,
  p_actor_id text DEFAULT NULL,
  p_duration_ms integer DEFAULT 0,
  p_cost_usd numeric DEFAULT 0.000000,
  p_token_count integer DEFAULT 0,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_id uuid;
  v_existing_id uuid;
  v_now timestamptz := now();
  v_today date := v_now::date;
  v_channel text := COALESCE(p_channel, 'all');
BEGIN
  -- 1. Idempotency Check: prevent duplicate event ingestion & metric inflation
  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_existing_id
    FROM public.analytics_events
    WHERE account_id = p_account_id AND idempotency_key = p_idempotency_key;

    IF v_existing_id IS NOT NULL THEN
      RETURN v_existing_id;
    END IF;
  END IF;

  -- 2. Insert into detailed analytics_events
  INSERT INTO public.analytics_events (
    account_id,
    event_category,
    event_type,
    entity_id,
    idempotency_key,
    channel,
    actor_type,
    actor_id,
    duration_ms,
    cost_usd,
    token_count,
    metadata,
    created_at
  ) VALUES (
    p_account_id,
    p_event_category,
    p_event_type,
    p_entity_id,
    p_idempotency_key,
    p_channel,
    p_actor_type,
    p_actor_id,
    GREATEST(0, p_duration_ms),
    GREATEST(0, p_cost_usd),
    GREATEST(0, p_token_count),
    COALESCE(p_metadata, '{}'::jsonb),
    v_now
  )
  RETURNING id INTO v_event_id;

  -- Upsert daily aggregate rollups
  INSERT INTO public.analytics_daily_metrics (
    account_id,
    metric_date,
    channel,
    total_conversations,
    new_conversations,
    resolved_conversations,
    inbound_messages,
    outbound_messages,
    ai_executions,
    ai_cost_usd,
    ai_prompt_tokens,
    ai_completion_tokens,
    avg_first_response_time_ms,
    avg_resolution_time_ms,
    handoff_count,
    workflow_runs,
    workflow_failures,
    updated_at
  ) VALUES (
    p_account_id,
    v_today,
    v_channel,
    CASE WHEN p_event_type = 'conversation_created' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'conversation_created' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'conversation_resolved' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'message_inbound' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'message_outbound' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'ai_turn_executed' THEN 1 ELSE 0 END,
    GREATEST(0, p_cost_usd),
    CASE WHEN p_event_type = 'ai_turn_executed' THEN GREATEST(0, p_token_count) ELSE 0 END,
    0,
    CASE WHEN p_event_type = 'first_reply' THEN GREATEST(0, p_duration_ms) ELSE 0 END,
    CASE WHEN p_event_type = 'conversation_resolved' THEN GREATEST(0, p_duration_ms) ELSE 0 END,
    CASE WHEN p_event_type = 'handoff_triggered' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'workflow_started' THEN 1 ELSE 0 END,
    CASE WHEN p_event_type = 'workflow_failed' THEN 1 ELSE 0 END,
    v_now
  )
  ON CONFLICT (account_id, metric_date, channel) DO UPDATE
  SET
    new_conversations = analytics_daily_metrics.new_conversations + CASE WHEN p_event_type = 'conversation_created' THEN 1 ELSE 0 END,
    resolved_conversations = analytics_daily_metrics.resolved_conversations + CASE WHEN p_event_type = 'conversation_resolved' THEN 1 ELSE 0 END,
    inbound_messages = analytics_daily_metrics.inbound_messages + CASE WHEN p_event_type = 'message_inbound' THEN 1 ELSE 0 END,
    outbound_messages = analytics_daily_metrics.outbound_messages + CASE WHEN p_event_type = 'message_outbound' THEN 1 ELSE 0 END,
    ai_executions = analytics_daily_metrics.ai_executions + CASE WHEN p_event_type = 'ai_turn_executed' THEN 1 ELSE 0 END,
    ai_cost_usd = analytics_daily_metrics.ai_cost_usd + GREATEST(0, p_cost_usd),
    ai_prompt_tokens = analytics_daily_metrics.ai_prompt_tokens + CASE WHEN p_event_type = 'ai_turn_executed' THEN GREATEST(0, p_token_count) ELSE 0 END,
    handoff_count = analytics_daily_metrics.handoff_count + CASE WHEN p_event_type = 'handoff_triggered' THEN 1 ELSE 0 END,
    workflow_runs = analytics_daily_metrics.workflow_runs + CASE WHEN p_event_type = 'workflow_started' THEN 1 ELSE 0 END,
    workflow_failures = analytics_daily_metrics.workflow_failures + CASE WHEN p_event_type = 'workflow_failed' THEN 1 ELSE 0 END,
    updated_at = v_now;

  RETURN v_event_id;
END;
$$;

