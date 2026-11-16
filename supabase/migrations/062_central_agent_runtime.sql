-- ============================================================
-- Central Agent Runtime Schema Extensions
-- Migration 062: Phase 4 Foundations
--
-- Extends the existing ai_usage_log, conversations, and ai_configs
-- tables to attribute message executions to specific AI agents and
-- immutable versions, track latency and cost, correlate execution
-- IDs, support conversation-level agent pinning, and provide an
-- instant rollback/feature-flag killswitch.
--
-- Zero new tables are created — purely additive columns and constraints.
-- ============================================================

-- 1. Extend ai_usage_log with agent attribution and cost telemetry
ALTER TABLE public.ai_usage_log
  ADD COLUMN IF NOT EXISTS agent_id uuid REFERENCES public.ai_agents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS agent_version_id uuid REFERENCES public.ai_agent_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS execution_id text,
  ADD COLUMN IF NOT EXISTS latency_ms integer,
  ADD COLUMN IF NOT EXISTS cost_usd numeric(10, 6);

-- Widen mode CHECK to permit 'agent_runtime' while preserving all existing modes
ALTER TABLE public.ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;

ALTER TABLE public.ai_usage_log
  ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'compare', 'agent', 'agent_runtime'));

CREATE INDEX IF NOT EXISTS idx_ai_usage_log_agent_id
  ON public.ai_usage_log(agent_id);

CREATE INDEX IF NOT EXISTS idx_ai_usage_log_agent_version_id
  ON public.ai_usage_log(agent_version_id);

CREATE INDEX IF NOT EXISTS idx_ai_usage_log_execution_id
  ON public.ai_usage_log(execution_id);

-- 2. Extend conversations with pinned agent attribution
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS active_agent_id uuid REFERENCES public.ai_agents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS active_agent_version_id uuid REFERENCES public.ai_agent_versions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_active_agent_id
  ON public.conversations(active_agent_id);

-- 3. Extend ai_configs with central agent runtime feature flag / killswitch
ALTER TABLE public.ai_configs
  ADD COLUMN IF NOT EXISTS use_central_agent_runtime boolean NOT NULL DEFAULT false;

-- Document columns
COMMENT ON COLUMN public.ai_usage_log.agent_id IS 'AI agent that executed the turn, if triggered via Central Agent Runtime';
COMMENT ON COLUMN public.ai_usage_log.agent_version_id IS 'Immutable snapshot version that was executed';
COMMENT ON COLUMN public.ai_usage_log.execution_id IS 'Unique execution correlation identifier across ReAct tool loops';
COMMENT ON COLUMN public.ai_usage_log.latency_ms IS 'Wall-clock execution latency in milliseconds';
COMMENT ON COLUMN public.ai_usage_log.cost_usd IS 'Calculated token execution cost in USD based on model_pricing';
COMMENT ON COLUMN public.conversations.active_agent_id IS 'Agent assigned to auto-reply to this conversation thread';
COMMENT ON COLUMN public.conversations.active_agent_version_id IS 'Pinned version snapshot for this conversation';
COMMENT ON COLUMN public.ai_configs.use_central_agent_runtime IS 'Feature flag to route incoming WhatsApp turns through Central Agent Runtime instead of legacy auto-reply';
