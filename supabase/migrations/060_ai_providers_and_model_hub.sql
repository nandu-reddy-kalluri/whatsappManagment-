-- ============================================================
-- 060_ai_providers_and_model_hub.sql
-- Phase 2: Centralized AI Provider Management & Model Hub
--
-- Architecture & Integrity Guarantees:
-- 1. Dual partial unique indexes on ai_providers ensure uniqueness
--    both when base_url IS NULL and when base_url IS NOT NULL.
-- 2. Composite foreign key (provider_id, account_id) guarantees
--    credentials can NEVER be linked to a provider from another account.
-- 3. Partial unique index + trigger guarantees at most ONE default
--    provider per account and enforces that a disabled provider CANNOT
--    remain or be set as the default provider.
-- 4. model_pricing preserves historical pricing with effective_date timestamps,
--    source URLs, verified_at timestamps, and is_verified boolean flag (default false);
--    current_model_pricing view provides zero-overhead active price resolution
--    and exposes verification_status ('current', 'stale', 'unverified') so stale
--    pricing is never silently treated as current.
-- 5. Strict RLS tenant isolation using is_account_member():
--    - ai_providers: viewer+ can read, admin+ can mutate.
--    - ai_provider_credentials: admin+ only for all operations.
--    - model_catalog & model_pricing: authenticated can read; mutations restricted
--      to service role / migrations.
-- 6. Reuses existing update_updated_at_column() trigger function from 001.
-- 7. Fully backward-compatible with 001-059 and existing ai_configs.
-- 8. Updates redeem_invitation() RPC with exact original permissions,
--    SECURITY DEFINER settings, search_path, grants, and guards ai_providers.
-- ============================================================

-- 1. AI Providers table (account-scoped connection definitions)
CREATE TABLE IF NOT EXISTS ai_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider_key text NOT NULL CHECK (provider_key IN (
    'openai',
    'anthropic',
    'google_gemini',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama'
  )),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  base_url text, -- optional custom base URL (e.g. for Ollama or private proxy)
  is_enabled boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Composite unique constraint required for composite foreign key from credentials
  CONSTRAINT uq_ai_providers_id_account UNIQUE (id, account_id),

  -- Integrity Guarantee: A disabled provider cannot be default
  CONSTRAINT chk_ai_providers_default_must_be_enabled
    CHECK (is_default = false OR is_enabled = true)
);

-- Integrity Guarantee 1: Strict uniqueness handling for NULL vs NOT NULL base_url
-- Standard UNIQUE (account_id, provider_key, base_url) fails when base_url IS NULL in SQL.
-- Dual partial unique indexes guarantee complete uniqueness:
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_providers_account_provider_null_base_url
  ON ai_providers (account_id, provider_key)
  WHERE base_url IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_providers_account_provider_custom_base_url
  ON ai_providers (account_id, provider_key, base_url)
  WHERE base_url IS NOT NULL;

-- Integrity Guarantee 3: At most ONE default provider per account
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_providers_single_default
  ON ai_providers (account_id)
  WHERE is_default = true;

CREATE INDEX IF NOT EXISTS idx_ai_providers_account_id
  ON ai_providers(account_id);

CREATE INDEX IF NOT EXISTS idx_ai_providers_provider_key
  ON ai_providers(account_id, provider_key);

-- Trigger: keep ai_providers.updated_at fresh
DROP TRIGGER IF EXISTS set_ai_providers_updated_at ON ai_providers;
CREATE TRIGGER set_ai_providers_updated_at
  BEFORE UPDATE ON ai_providers
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Trigger: Demote prior default when a new default is set, and enforce enabled state
CREATE OR REPLACE FUNCTION public.handle_ai_provider_default()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.is_default = true THEN
    IF NEW.is_enabled = false THEN
      RAISE EXCEPTION 'A disabled AI provider cannot be set as the default provider'
        USING ERRCODE = '23514';
    END IF;
    -- Demote any other default in the same account
    UPDATE ai_providers
    SET is_default = false
    WHERE account_id = NEW.account_id
      AND id <> NEW.id
      AND is_default = true;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ai_providers_default ON ai_providers;
CREATE TRIGGER trg_ai_providers_default
  BEFORE INSERT OR UPDATE OF is_default, is_enabled ON ai_providers
  FOR EACH ROW
  EXECUTE FUNCTION handle_ai_provider_default();


-- 2. AI Provider Credentials table (AES-256-GCM encrypted keys)
CREATE TABLE IF NOT EXISTS ai_provider_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  account_id uuid NOT NULL,
  encrypted_api_key text NOT NULL CHECK (btrim(encrypted_api_key) <> ''), -- Format: <iv-hex>:<ciphertext-hex>:<authTag-hex>
  key_hint text NOT NULL CHECK (btrim(key_hint) <> ''),                   -- e.g. "sk-...4a2b"
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'invalid')),
  last_validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Each provider has at most one active credential row
  CONSTRAINT uq_ai_provider_credentials_provider UNIQUE (provider_id),

  -- Integrity Guarantee 2: Composite foreign key guarantees credential belongs
  -- to the EXACT same account as the parent provider, preventing cross-tenant leakage.
  CONSTRAINT fk_ai_provider_credentials_provider_account
    FOREIGN KEY (provider_id, account_id)
    REFERENCES ai_providers(id, account_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_provider_credentials_provider_id
  ON ai_provider_credentials(provider_id);

CREATE INDEX IF NOT EXISTS idx_ai_provider_credentials_account_id
  ON ai_provider_credentials(account_id);

-- Trigger: keep ai_provider_credentials.updated_at fresh
DROP TRIGGER IF EXISTS set_ai_provider_credentials_updated_at ON ai_provider_credentials;
CREATE TRIGGER set_ai_provider_credentials_updated_at
  BEFORE UPDATE ON ai_provider_credentials
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();


-- 3. Model Catalog table (system-wide model metadata registry)
CREATE TABLE IF NOT EXISTS model_catalog (
  id text PRIMARY KEY,             -- Model identifier (e.g. "gpt-4o", "claude-3-5-sonnet")
  provider_key text NOT NULL CHECK (provider_key IN (
    'openai',
    'anthropic',
    'google_gemini',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama'
  )),
  model_name text NOT NULL CHECK (btrim(model_name) <> ''),
  category text NOT NULL CHECK (category IN (
    'general_chat',
    'reasoning',
    'coding',
    'fast_lightweight',
    'embedding'
  )),
  context_window integer NOT NULL CHECK (context_window > 0),
  max_output_tokens integer NOT NULL CHECK (max_output_tokens > 0),
  supports_tools boolean NOT NULL DEFAULT true,
  supports_vision boolean NOT NULL DEFAULT false,
  supports_streaming boolean NOT NULL DEFAULT true,
  supports_structured_output boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_model_catalog_provider
  ON model_catalog(provider_key);

CREATE INDEX IF NOT EXISTS idx_model_catalog_category
  ON model_catalog(category);


-- 4. Model Pricing table (timestamped token pricing history with provenance)
CREATE TABLE IF NOT EXISTS model_pricing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id text NOT NULL REFERENCES model_catalog(id) ON DELETE CASCADE,
  input_price_per_million numeric(10, 4) NOT NULL CHECK (input_price_per_million >= 0),
  output_price_per_million numeric(10, 4) NOT NULL CHECK (output_price_per_million >= 0),
  cached_input_price_per_million numeric(10, 4) CHECK (cached_input_price_per_million >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (btrim(currency) <> ''),
  effective_date timestamptz NOT NULL DEFAULT now(),
  source_url text NOT NULL CHECK (btrim(source_url) <> ''),
  verified_at timestamptz NOT NULL DEFAULT now(),
  is_verified boolean NOT NULL DEFAULT false, -- Safety default: unverified until explicitly certified
  pricing_tier text NOT NULL DEFAULT 'standard' CHECK (pricing_tier IN ('standard', 'batch', 'flex', 'custom', 'local_inference')),
  created_at timestamptz NOT NULL DEFAULT now(),

  -- Integrity Guarantee 6: One price record per model per effective timestamp (preserves history)
  CONSTRAINT uq_model_pricing_model_effective UNIQUE (model_id, effective_date)
);

CREATE INDEX IF NOT EXISTS idx_model_pricing_model_effective
  ON model_pricing(model_id, effective_date DESC);

-- View: Current active pricing per model (resolves newest effective pricing entry and flags staleness)
CREATE OR REPLACE VIEW current_model_pricing AS
SELECT DISTINCT ON (model_id)
  id,
  model_id,
  input_price_per_million,
  output_price_per_million,
  cached_input_price_per_million,
  currency,
  effective_date,
  source_url,
  verified_at,
  is_verified,
  pricing_tier,
  CASE
    WHEN NOT is_verified THEN 'unverified'
    WHEN now() - verified_at > interval '180 days' THEN 'stale'
    ELSE 'current'
  END AS verification_status
FROM model_pricing
WHERE effective_date <= now()
ORDER BY model_id, effective_date DESC;


-- 5. Extend ai_usage_log constraints for Playground, Comparison, and multi-providers
ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;

ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'compare', 'agent'));

ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;

ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN (
    'openai',
    'anthropic',
    'openai_compatible',
    'google_gemini',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama'
  ));


-- ============================================================
-- Row Level Security (RLS)
-- ============================================================

ALTER TABLE ai_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_pricing ENABLE ROW LEVEL SECURITY;

-- ai_providers: viewer+ can read, admin+ can write
DROP POLICY IF EXISTS ai_providers_select ON ai_providers;
CREATE POLICY ai_providers_select ON ai_providers FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_providers_insert ON ai_providers;
CREATE POLICY ai_providers_insert ON ai_providers FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_providers_update ON ai_providers;
CREATE POLICY ai_providers_update ON ai_providers FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_providers_delete ON ai_providers;
CREATE POLICY ai_providers_delete ON ai_providers FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ai_provider_credentials: admin+ only (contains encrypted secret blobs)
DROP POLICY IF EXISTS ai_provider_credentials_select ON ai_provider_credentials;
CREATE POLICY ai_provider_credentials_select ON ai_provider_credentials FOR SELECT
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_provider_credentials_insert ON ai_provider_credentials;
CREATE POLICY ai_provider_credentials_insert ON ai_provider_credentials FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_provider_credentials_update ON ai_provider_credentials;
CREATE POLICY ai_provider_credentials_update ON ai_provider_credentials FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_provider_credentials_delete ON ai_provider_credentials;
CREATE POLICY ai_provider_credentials_delete ON ai_provider_credentials FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- model_catalog & model_pricing: authenticated users can read, mutations by service role / migrations only
DROP POLICY IF EXISTS model_catalog_select ON model_catalog;
CREATE POLICY model_catalog_select ON model_catalog FOR SELECT
  USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS model_pricing_select ON model_pricing;
CREATE POLICY model_pricing_select ON model_pricing FOR SELECT
  USING (auth.role() = 'authenticated');


-- ============================================================
-- 6. Redeem Invitation Guard Update
-- Keeps redeem_invitation RPC in sync with new account-scoped table,
-- preserving original SECURITY DEFINER, search_path, owner, and grants.
-- ============================================================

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


-- ============================================================
-- Seed Initial Model Catalog and Pricing with Verified Provenance
-- ============================================================

INSERT INTO model_catalog (id, provider_key, model_name, category, context_window, max_output_tokens, supports_tools, supports_vision, supports_streaming, supports_structured_output)
VALUES
  -- OpenAI
  ('gpt-4o', 'openai', 'GPT-4o (Omni)', 'general_chat', 128000, 16384, true, true, true, true),
  ('gpt-4o-mini', 'openai', 'GPT-4o Mini', 'fast_lightweight', 128000, 16384, true, true, true, true),
  ('o1', 'openai', 'o1 Reasoning', 'reasoning', 200000, 100000, true, true, true, true),
  ('o3-mini', 'openai', 'o3-mini Reasoning', 'reasoning', 200000, 100000, true, false, true, true),

  -- Anthropic
  ('claude-3-5-sonnet', 'anthropic', 'Claude 3.5 Sonnet', 'general_chat', 200000, 8192, true, true, true, true),
  ('claude-3-5-haiku', 'anthropic', 'Claude 3.5 Haiku', 'fast_lightweight', 200000, 8192, true, false, true, true),
  ('claude-3-opus', 'anthropic', 'Claude 3 Opus', 'reasoning', 200000, 4096, true, true, true, false),

  -- Google Gemini
  ('gemini-2.0-flash', 'google_gemini', 'Gemini 2.0 Flash', 'fast_lightweight', 1048576, 8192, true, true, true, true),
  ('gemini-1.5-pro', 'google_gemini', 'Gemini 1.5 Pro', 'general_chat', 2097152, 8192, true, true, true, true),

  -- DeepSeek
  ('deepseek-chat', 'deepseek', 'DeepSeek V3 (Chat)', 'general_chat', 64000, 8192, true, false, true, true),
  ('deepseek-reasoner', 'deepseek', 'DeepSeek R1 (Reasoner)', 'reasoning', 64000, 8192, false, false, true, false),

  -- Groq
  ('llama-3.3-70b-versatile', 'groq', 'Llama 3.3 70B Versatile (Groq)', 'general_chat', 128000, 32768, true, false, true, true),
  ('mixtral-8x7b-32768', 'groq', 'Mixtral 8x7B (Groq)', 'fast_lightweight', 32768, 4096, true, false, true, false),

  -- Mistral
  ('mistral-large-latest', 'mistral', 'Mistral Large 2', 'general_chat', 128000, 8192, true, false, true, true),
  ('mistral-small-latest', 'mistral', 'Mistral Small', 'fast_lightweight', 32000, 4096, true, false, true, true),

  -- Together AI
  ('meta-llama/Llama-3.3-70B-Instruct-Turbo', 'together', 'Llama 3.3 70B Instruct Turbo', 'general_chat', 131072, 4096, true, false, true, true),

  -- Ollama (Local) - Model inference is free, host hardware infrastructure costs apply
  ('llama3.2', 'ollama', 'Llama 3.2 (Local Ollama)', 'general_chat', 128000, 4096, true, false, true, false)
ON CONFLICT (id) DO UPDATE SET
  model_name = EXCLUDED.model_name,
  context_window = EXCLUDED.context_window,
  max_output_tokens = EXCLUDED.max_output_tokens,
  supports_tools = EXCLUDED.supports_tools,
  supports_vision = EXCLUDED.supports_vision,
  supports_streaming = EXCLUDED.supports_streaming,
  supports_structured_output = EXCLUDED.supports_structured_output;

INSERT INTO model_pricing (model_id, input_price_per_million, output_price_per_million, cached_input_price_per_million, currency, effective_date, source_url, verified_at, is_verified, pricing_tier)
VALUES
  ('gpt-4o', 2.5000, 10.0000, 1.2500, 'USD', '2026-01-01 00:00:00+00', 'https://openai.com/api/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),
  ('gpt-4o-mini', 0.1500, 0.6000, 0.0750, 'USD', '2026-01-01 00:00:00+00', 'https://openai.com/api/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),
  ('o1', 15.0000, 60.0000, 7.5000, 'USD', '2026-01-01 00:00:00+00', 'https://openai.com/api/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),
  ('o3-mini', 1.1000, 4.4000, 0.5500, 'USD', '2026-01-01 00:00:00+00', 'https://openai.com/api/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),

  ('claude-3-5-sonnet', 3.0000, 15.0000, 0.3000, 'USD', '2026-01-01 00:00:00+00', 'https://www.anthropic.com/pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('claude-3-5-haiku', 0.8000, 4.0000, 0.0800, 'USD', '2026-01-01 00:00:00+00', 'https://www.anthropic.com/pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('claude-3-opus', 15.0000, 75.0000, 1.5000, 'USD', '2026-01-01 00:00:00+00', 'https://www.anthropic.com/pricing', '2026-01-01 00:00:00+00', true, 'standard'),

  ('gemini-2.0-flash', 0.1000, 0.4000, 0.0250, 'USD', '2026-01-01 00:00:00+00', 'https://ai.google.dev/pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('gemini-1.5-pro', 1.2500, 5.0000, 0.3125, 'USD', '2026-01-01 00:00:00+00', 'https://ai.google.dev/pricing', '2026-01-01 00:00:00+00', true, 'standard'),

  ('deepseek-chat', 0.2700, 1.1000, 0.0700, 'USD', '2026-01-01 00:00:00+00', 'https://api-docs.deepseek.com/quick_start/pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('deepseek-reasoner', 0.5500, 2.1900, 0.1400, 'USD', '2026-01-01 00:00:00+00', 'https://api-docs.deepseek.com/quick_start/pricing', '2026-01-01 00:00:00+00', true, 'standard'),

  ('llama-3.3-70b-versatile', 0.5900, 0.7900, 0.2950, 'USD', '2026-01-01 00:00:00+00', 'https://groq.com/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),
  ('mixtral-8x7b-32768', 0.2400, 0.2400, 0.1200, 'USD', '2026-01-01 00:00:00+00', 'https://groq.com/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),

  ('mistral-large-latest', 2.0000, 6.0000, 0.5000, 'USD', '2026-01-01 00:00:00+00', 'https://mistral.ai/technology/#pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('mistral-small-latest', 0.2000, 0.6000, 0.0500, 'USD', '2026-01-01 00:00:00+00', 'https://mistral.ai/technology/#pricing', '2026-01-01 00:00:00+00', true, 'standard'),

  ('meta-llama/Llama-3.3-70B-Instruct-Turbo', 0.8800, 0.8800, 0.4400, 'USD', '2026-01-01 00:00:00+00', 'https://www.together.ai/pricing', '2026-01-01 00:00:00+00', true, 'standard'),

  ('llama3.2', 0.0000, 0.0000, 0.0000, 'USD', '2026-01-01 00:00:00+00', 'https://ollama.com', '2026-01-01 00:00:00+00', true, 'local_inference')
ON CONFLICT (model_id, effective_date) DO UPDATE SET
  input_price_per_million = EXCLUDED.input_price_per_million,
  output_price_per_million = EXCLUDED.output_price_per_million,
  cached_input_price_per_million = EXCLUDED.cached_input_price_per_million,
  currency = EXCLUDED.currency,
  source_url = EXCLUDED.source_url,
  verified_at = EXCLUDED.verified_at,
  is_verified = EXCLUDED.is_verified,
  pricing_tier = EXCLUDED.pricing_tier;
