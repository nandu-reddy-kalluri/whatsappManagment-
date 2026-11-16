-- ============================================================
-- Migration 068: Visual Workflow Builder Extensions (Phase 10)
--
-- Adds:
-- 1. Widens `flow_nodes.node_type` constraint to include:
--    'group', 'ai_agent', 'http_fetch', 'wait'
-- 2. Extends `flows` with canvas_viewport and declared_variables
-- 3. Extends `flow_runs` with step_count, last_node_key, and wake_at
-- 4. Redesigns active run concurrency:
--    Drops legacy single-run index `idx_one_active_run_per_contact`
--    Creates flow-scoped concurrency index `idx_one_active_run_per_contact_flow`
--    Creates thread lookup index `idx_flow_runs_thread_lookup`
-- 5. Updates `replace_flow_nodes` stored procedure with tenant authorization
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- 1. Widen flow_nodes node_type check constraint
ALTER TABLE flow_nodes
  DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;

ALTER TABLE flow_nodes
  ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'group',
    'send_buttons',
    'send_list',
    'send_message',
    'send_media',
    'collect_input',
    'condition',
    'set_tag',
    'ai_agent',
    'http_fetch',
    'wait',
    'handoff',
    'end'
  ));

-- 2. Extend flows table with canvas metadata and variables
ALTER TABLE flows
  ADD COLUMN IF NOT EXISTS canvas_viewport JSONB NOT NULL DEFAULT '{"x": 0, "y": 0, "zoom": 1}'::jsonb;

ALTER TABLE flows
  ADD COLUMN IF NOT EXISTS declared_variables JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 3. Extend flow_runs with execution telemetry and delay timers
ALTER TABLE flow_runs
  ADD COLUMN IF NOT EXISTS step_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE flow_runs
  ADD COLUMN IF NOT EXISTS last_node_key TEXT;

ALTER TABLE flow_runs
  ADD COLUMN IF NOT EXISTS wake_at TIMESTAMPTZ;

-- Index for cron delay runner to efficiently sweep sleeping runs
CREATE INDEX IF NOT EXISTS idx_flow_runs_wake_at
  ON flow_runs(wake_at)
  WHERE status = 'active' AND wake_at IS NOT NULL;

-- 4. Redesign active run concurrency
-- Drop legacy single-active-run-per-contact constraint
DROP INDEX IF EXISTS idx_one_active_run_per_contact;

-- Create flow-scoped concurrency index: at most one active run per contact per flow
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact_flow
  ON flow_runs(account_id, contact_id, flow_id)
  WHERE status = 'active';

-- Index to quickly look up active runs bound to a specific conversation
CREATE INDEX IF NOT EXISTS idx_flow_runs_conversation_active
  ON flow_runs(conversation_id, status)
  WHERE status = 'active';

-- 5. Update atomic stored procedure for replacing flow nodes
CREATE OR REPLACE FUNCTION public.replace_flow_nodes(
  p_flow_id UUID,
  p_nodes JSONB
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_cancelled INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array' THEN
    RAISE EXCEPTION 'p_nodes must be a JSON array' USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM flows
  WHERE id = p_flow_id
  FOR UPDATE;

  IF v_account_id IS NULL OR NOT is_account_member(v_account_id, 'agent') THEN
    RAISE EXCEPTION 'Flow not found or access denied' USING ERRCODE = '42501';
  END IF;

  DELETE FROM flow_nodes WHERE flow_id = p_flow_id;

  INSERT INTO flow_nodes (flow_id, node_key, node_type, config, position_x, position_y)
  SELECT
    p_flow_id,
    n->>'node_key',
    n->>'node_type',
    COALESCE(n->'config', '{}'::jsonb),
    COALESCE((n->>'position_x')::INTEGER, 0),
    COALESCE((n->>'position_y')::INTEGER, 0)
  FROM jsonb_array_elements(p_nodes) AS n;

  UPDATE flow_runs r
  SET status = 'cancelled',
      ended_at = NOW(),
      end_reason = 'current_node_removed'
  WHERE r.flow_id = p_flow_id
    AND r.status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_nodes) AS elem
      WHERE elem->>'node_key' = r.current_node_key
    );

  GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  RETURN v_cancelled;
END;
$$;

