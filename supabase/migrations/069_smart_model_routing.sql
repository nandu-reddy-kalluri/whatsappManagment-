-- ============================================================
-- Migration 069: Smart Model Routing, Provider Health & Decisions
--
-- Implements Phase 11 Smart Model Routing schema:
-- 1. ai_routing_policies    - Account-level routing preferences, budget caps, and model filters.
-- 2. ai_routing_decisions   - Structured, explainable decision audit log for operator transparency (ROUT-03).
-- 3. ai_provider_health     - Provider circuit breaker and reliability tracking (ROUT-02).
--
-- Security & Multi-Tenancy:
-- - Strict compound account_id scoping.
-- - RLS policies restricting read/write to account admins (is_account_member).
-- - Non-destructive, additive migration.
-- ============================================================

-- 1. Account Routing Policies table
CREATE TABLE IF NOT EXISTS public.ai_routing_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  default_strategy text NOT NULL DEFAULT 'balanced' CHECK (
    default_strategy IN ('lowest_cost', 'fastest_response', 'quality_preferred', 'balanced', 'task_specific')
  ),
  budget_limit_usd_per_turn numeric(10, 4) NOT NULL DEFAULT 0.1000 CHECK (budget_limit_usd_per_turn > 0),
  monthly_budget_usd numeric(10, 2) NOT NULL DEFAULT 100.00 CHECK (monthly_budget_usd > 0),
  fallback_enabled boolean NOT NULL DEFAULT true,
  allowed_models text[] DEFAULT NULL,
  disabled_models text[] DEFAULT NULL,
  preferred_providers text[] DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_ai_routing_policies_account UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_routing_policies_account
  ON public.ai_routing_policies(account_id);

ALTER TABLE public.ai_routing_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_routing_policies_admin_all ON public.ai_routing_policies;
CREATE POLICY ai_routing_policies_admin_all ON public.ai_routing_policies
  FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));


-- 2. Smart Model Routing Decisions Audit Log (ROUT-03)
CREATE TABLE IF NOT EXISTS public.ai_routing_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  execution_id text,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  agent_id uuid REFERENCES public.ai_agents(id) ON DELETE SET NULL,
  strategy text NOT NULL,
  task_type text NOT NULL,
  selected_model_id text NOT NULL,
  selected_provider text NOT NULL,
  candidates_evaluated jsonb NOT NULL DEFAULT '[]'::jsonb,
  decision_reason text NOT NULL,
  estimated_cost_usd numeric(10, 6) DEFAULT 0.000000,
  actual_cost_usd numeric(10, 6),
  latency_ms integer,
  fallback_triggered boolean NOT NULL DEFAULT false,
  fallback_chain text[] DEFAULT ARRAY[]::text[],
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_routing_decisions_account_created
  ON public.ai_routing_decisions(account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_routing_decisions_execution
  ON public.ai_routing_decisions(execution_id);

ALTER TABLE public.ai_routing_decisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_routing_decisions_admin_all ON public.ai_routing_decisions;
CREATE POLICY ai_routing_decisions_admin_all ON public.ai_routing_decisions
  FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));


-- 3. Provider Reliability & Circuit Breaker Health Tracking (ROUT-02)
CREATE TABLE IF NOT EXISTS public.ai_provider_health (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  provider_key text NOT NULL,
  status text NOT NULL DEFAULT 'healthy' CHECK (status IN ('healthy', 'degraded', 'unhealthy')),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  total_failures integer NOT NULL DEFAULT 0 CHECK (total_failures >= 0),
  total_successes integer NOT NULL DEFAULT 0 CHECK (total_successes >= 0),
  last_failure_reason text,
  last_failure_at timestamptz,
  last_success_at timestamptz,
  circuit_open_until timestamptz,
  avg_latency_ms integer NOT NULL DEFAULT 0 CHECK (avg_latency_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_ai_provider_health_account_provider UNIQUE (account_id, provider_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_provider_health_account
  ON public.ai_provider_health(account_id);

ALTER TABLE public.ai_provider_health ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_provider_health_admin_all ON public.ai_provider_health;
CREATE POLICY ai_provider_health_admin_all ON public.ai_provider_health
  FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

