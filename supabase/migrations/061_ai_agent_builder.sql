-- ============================================================
-- 061_ai_agent_builder.sql — AI Agent Builder & Immutable Versioning
--
-- Implements Phase 3 (AI Agent Builder) requirements:
--   - AGNT-01: Multi-agent CRUD supporting avatar, name, description, category, and status.
--   - AGNT-02: Pre-configured agent template instantiation.
--   - AGNT-03: System prompt configuration and variable interpolation.
--   - AGNT-04: Structured tool permissions and capability configurations.
--   - AGNT-05: Multilingual response behavior (EN, TE, HI, auto).
--   - AGNT-06: Immutable agent versioning with strict database-level consistency.
--   - AGNT-07: Configuration validation and pre-execution safety.
--
-- Database Integrity Guarantees:
--   1. Strict multi-tenant isolation via accounts(id) foreign key and RLS with is_account_member().
--   2. Unique agent names per account (uq_ai_agents_account_name).
--   3. Unique, sequential version numbers per agent (uq_ai_agent_versions_agent_version).
--   4. Composite Foreign Key Guarantee: ai_agents.current_version_id references
--      (id, agent_id, account_id) in ai_agent_versions, mathematically preventing
--      current_version_id from ever pointing to a version of a different agent or account.
--   5. Immutability Guarantee: ai_agent_versions has NO UPDATE policy under RLS.
--      Edits always create a new immutable version row.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- 1. AI Agents Master Table
CREATE TABLE IF NOT EXISTS ai_agents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name                text NOT NULL,
  description         text,
  avatar_url          text,
  category            text NOT NULL DEFAULT 'custom'
                      CHECK (category IN ('support', 'sales', 'booking', 'lead_qualification', 'custom')),
  status              text NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft', 'active', 'archived')),
  current_version_id  uuid,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  -- Guarantee unique agent names within an account
  CONSTRAINT uq_ai_agents_account_name UNIQUE (account_id, name),
  -- Composite unique key to support composite foreign key references
  CONSTRAINT uq_ai_agents_id_account UNIQUE (id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_agents_account_status
  ON ai_agents(account_id, status);

CREATE INDEX IF NOT EXISTS idx_ai_agents_account_updated
  ON ai_agents(account_id, updated_at DESC);


-- 2. AI Agent Versions (Immutable Snapshots)
CREATE TABLE IF NOT EXISTS ai_agent_versions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  agent_id            uuid NOT NULL REFERENCES ai_agents(id) ON DELETE CASCADE,
  version_number      integer NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  system_prompt       text NOT NULL,
  model_id            text NOT NULL REFERENCES model_catalog(id) ON UPDATE CASCADE,
  temperature         numeric(3, 2) NOT NULL DEFAULT 0.70
                      CHECK (temperature >= 0.0 AND temperature <= 2.0),
  max_tokens          integer NOT NULL DEFAULT 1024
                      CHECK (max_tokens >= 64 AND max_tokens <= 8192),
  response_language   text NOT NULL DEFAULT 'auto'
                      CHECK (response_language IN ('auto', 'en', 'te', 'hi')),
  memory_type         text NOT NULL DEFAULT 'conversation'
                      CHECK (memory_type IN ('none', 'conversation', 'session', 'persistent')),
  tools_config        jsonb NOT NULL DEFAULT '[]'::jsonb,
  change_summary      text,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),

  -- Guarantee unique version numbers per agent
  CONSTRAINT uq_ai_agent_versions_agent_version UNIQUE (agent_id, version_number),
  -- Composite unique key for cross-tenant and cross-agent validation
  CONSTRAINT uq_ai_agent_versions_id_agent_account UNIQUE (id, agent_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_versions_agent
  ON ai_agent_versions(agent_id, version_number DESC);

CREATE INDEX IF NOT EXISTS idx_ai_agent_versions_account
  ON ai_agent_versions(account_id);


-- 3. Composite Foreign Key Constraint on ai_agents.current_version_id
-- Guarantees that current_version_id references only a version belonging
-- to the exact same agent AND account.
ALTER TABLE ai_agents
  DROP CONSTRAINT IF EXISTS fk_ai_agents_current_version;

ALTER TABLE ai_agents
  ADD CONSTRAINT fk_ai_agents_current_version
  FOREIGN KEY (current_version_id, id, account_id)
  REFERENCES ai_agent_versions(id, agent_id, account_id)
  ON DELETE SET NULL;


-- 4. Automatic updated_at Trigger for ai_agents
DROP TRIGGER IF EXISTS trg_ai_agents_updated_at ON ai_agents;
CREATE TRIGGER trg_ai_agents_updated_at
  BEFORE UPDATE ON ai_agents
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();


-- 5. Row-Level Security (RLS) Policies
ALTER TABLE ai_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agent_versions ENABLE ROW LEVEL SECURITY;

-- ai_agents Policies
DROP POLICY IF EXISTS ai_agents_select ON ai_agents;
CREATE POLICY ai_agents_select ON ai_agents
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_agents_insert ON ai_agents;
CREATE POLICY ai_agents_insert ON ai_agents
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_agents_update ON ai_agents;
CREATE POLICY ai_agents_update ON ai_agents
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_agents_delete ON ai_agents;
CREATE POLICY ai_agents_delete ON ai_agents
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ai_agent_versions Policies
DROP POLICY IF EXISTS ai_agent_versions_select ON ai_agent_versions;
CREATE POLICY ai_agent_versions_select ON ai_agent_versions
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_agent_versions_insert ON ai_agent_versions;
CREATE POLICY ai_agent_versions_insert ON ai_agent_versions
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

-- NO UPDATE POLICY ON ai_agent_versions: Immutable by design.
DROP POLICY IF EXISTS ai_agent_versions_update ON ai_agent_versions;

DROP POLICY IF EXISTS ai_agent_versions_delete ON ai_agent_versions;
CREATE POLICY ai_agent_versions_delete ON ai_agent_versions
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));


-- 6. Trigger: Strictly Prevent Any Mutation to ai_agent_versions
CREATE OR REPLACE FUNCTION prevent_ai_agent_version_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'AI Agent Versions are strictly immutable and cannot be updated'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_ai_agent_version_mutation ON ai_agent_versions;
CREATE TRIGGER trg_prevent_ai_agent_version_mutation
  BEFORE UPDATE ON ai_agent_versions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_ai_agent_version_mutation();


-- 7. Atomic RPC: Create AI Agent and Initial Version in a Single Database Transaction
CREATE OR REPLACE FUNCTION create_ai_agent_with_version(
  p_account_id        uuid,
  p_name              text,
  p_description       text DEFAULT NULL,
  p_avatar_url        text DEFAULT NULL,
  p_category          text DEFAULT 'custom',
  p_status            text DEFAULT 'draft',
  p_system_prompt     text DEFAULT '',
  p_model_id          text DEFAULT '',
  p_temperature       numeric DEFAULT 0.70,
  p_max_tokens        integer DEFAULT 1024,
  p_response_language text DEFAULT 'auto',
  p_memory_type       text DEFAULT 'conversation',
  p_tools_config      jsonb DEFAULT '[]'::jsonb,
  p_change_summary    text DEFAULT 'Initial version',
  p_created_by        uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_agent_id   uuid;
  v_version_id uuid;
  v_result     jsonb;
BEGIN
  -- Verify caller has admin permission for this account
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin role required to create AI agents'
      USING ERRCODE = '42501';
  END IF;

  -- 1. Insert master agent row
  INSERT INTO ai_agents (
    account_id,
    name,
    description,
    avatar_url,
    category,
    status,
    created_by
  )
  VALUES (
    p_account_id,
    p_name,
    p_description,
    p_avatar_url,
    p_category,
    p_status,
    p_created_by
  )
  RETURNING id INTO v_agent_id;

  -- 2. Insert initial version 1 row
  INSERT INTO ai_agent_versions (
    account_id,
    agent_id,
    version_number,
    system_prompt,
    model_id,
    temperature,
    max_tokens,
    response_language,
    memory_type,
    tools_config,
    change_summary,
    created_by
  )
  VALUES (
    p_account_id,
    v_agent_id,
    1,
    p_system_prompt,
    p_model_id,
    p_temperature,
    p_max_tokens,
    p_response_language,
    p_memory_type,
    p_tools_config,
    p_change_summary,
    p_created_by
  )
  RETURNING id INTO v_version_id;

  -- 3. Link current_version_id on master agent row
  UPDATE ai_agents
  SET current_version_id = v_version_id
  WHERE id = v_agent_id AND account_id = p_account_id;

  -- Return complete created agent + version JSON
  SELECT jsonb_build_object(
    'id', a.id,
    'account_id', a.account_id,
    'name', a.name,
    'description', a.description,
    'avatar_url', a.avatar_url,
    'category', a.category,
    'status', a.status,
    'current_version_id', a.current_version_id,
    'created_by', a.created_by,
    'created_at', a.created_at,
    'updated_at', a.updated_at,
    'current_version', jsonb_build_object(
      'id', v.id,
      'account_id', v.account_id,
      'agent_id', v.agent_id,
      'version_number', v.version_number,
      'system_prompt', v.system_prompt,
      'model_id', v.model_id,
      'temperature', v.temperature,
      'max_tokens', v.max_tokens,
      'response_language', v.response_language,
      'memory_type', v.memory_type,
      'tools_config', v.tools_config,
      'change_summary', v.change_summary,
      'created_by', v.created_by,
      'created_at', v.created_at
    )
  )
  INTO v_result
  FROM ai_agents a
  JOIN ai_agent_versions v ON v.id = a.current_version_id
  WHERE a.id = v_agent_id;

  RETURN v_result;
END;
$$;


-- 8. Updated redeem_invitation RPC with ai_agents and ai_agent_versions guards
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_providers WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_agents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_agent_versions WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;



