-- ============================================================
-- Migration 072: Support xAI (Grok) & Extended Market AI Models
--
-- 1. Updates provider_key check constraints on ai_providers and model_catalog to include 'xai'.
-- 2. Seeds top market models for xAI (Grok 2, Grok 2 Vision, Grok Beta) and other top providers.
-- 3. Inserts verified current pricing benchmarks for new models.
-- ============================================================

-- 1. Update check constraint on ai_providers
ALTER TABLE ai_providers DROP CONSTRAINT IF EXISTS ai_providers_provider_key_check;
ALTER TABLE ai_providers ADD CONSTRAINT ai_providers_provider_key_check CHECK (
  provider_key IN (
    'openai',
    'anthropic',
    'google_gemini',
    'xai',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama'
  )
);

-- 2. Update check constraint on model_catalog
ALTER TABLE model_catalog DROP CONSTRAINT IF EXISTS model_catalog_provider_key_check;
ALTER TABLE model_catalog ADD CONSTRAINT model_catalog_provider_key_check CHECK (
  provider_key IN (
    'openai',
    'anthropic',
    'google_gemini',
    'xai',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama'
  )
);

-- 2b. Update check constraint on ai_configs
ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_provider_check;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_provider_check CHECK (
  provider IN (
    'openai',
    'anthropic',
    'google_gemini',
    'xai',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama',
    'openai_compatible'
  )
);

-- 3. Seed top market models
INSERT INTO model_catalog (
  id,
  provider_key,
  model_name,
  category,
  context_window,
  max_output_tokens,
  supports_tools,
  supports_vision,
  supports_streaming,
  supports_structured_output
)
VALUES
  -- xAI Grok
  ('grok-2-latest', 'xai', 'Grok 2 (Latest)', 'general_chat', 128000, 8192, true, true, true, true),
  ('grok-2-vision-latest', 'xai', 'Grok 2 Vision', 'general_chat', 32768, 8192, true, true, true, true),
  ('grok-beta', 'xai', 'Grok Beta', 'general_chat', 128000, 8192, true, false, true, true),

  -- Additional Top Market Models
  ('gemini-1.5-flash', 'google_gemini', 'Gemini 1.5 Flash', 'fast_lightweight', 1048576, 8192, true, true, true, true),
  ('llama-3.1-8b-instant', 'groq', 'Llama 3.1 8B Instant (Groq)', 'fast_lightweight', 128000, 8192, true, false, true, true),
  ('codestral-latest', 'mistral', 'Codestral (Mistral)', 'coding', 256000, 8192, true, false, true, true),
  ('qwen2.5-coder', 'ollama', 'Qwen 2.5 Coder (Local Ollama)', 'coding', 32768, 8192, true, false, true, true)
ON CONFLICT (id) DO UPDATE SET
  model_name = EXCLUDED.model_name,
  category = EXCLUDED.category,
  context_window = EXCLUDED.context_window,
  max_output_tokens = EXCLUDED.max_output_tokens,
  supports_tools = EXCLUDED.supports_tools,
  supports_vision = EXCLUDED.supports_vision,
  supports_streaming = EXCLUDED.supports_streaming,
  supports_structured_output = EXCLUDED.supports_structured_output;

-- 4. Seed pricing benchmarks
INSERT INTO model_pricing (
  model_id,
  input_price_per_million,
  output_price_per_million,
  cached_input_price_per_million,
  currency,
  effective_date,
  source_url,
  verified_at,
  is_verified,
  pricing_tier
)
VALUES
  ('grok-2-latest', 2.0000, 10.0000, 1.0000, 'USD', '2026-01-01 00:00:00+00', 'https://x.ai/api', '2026-01-01 00:00:00+00', true, 'standard'),
  ('grok-2-vision-latest', 2.0000, 10.0000, 1.0000, 'USD', '2026-01-01 00:00:00+00', 'https://x.ai/api', '2026-01-01 00:00:00+00', true, 'standard'),
  ('grok-beta', 5.0000, 15.0000, 2.5000, 'USD', '2026-01-01 00:00:00+00', 'https://x.ai/api', '2026-01-01 00:00:00+00', true, 'standard'),
  ('gemini-1.5-flash', 0.0750, 0.3000, 0.0187, 'USD', '2026-01-01 00:00:00+00', 'https://ai.google.dev/pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('llama-3.1-8b-instant', 0.0500, 0.0800, 0.0250, 'USD', '2026-01-01 00:00:00+00', 'https://groq.com/pricing/', '2026-01-01 00:00:00+00', true, 'standard'),
  ('codestral-latest', 0.2000, 0.6000, 0.0500, 'USD', '2026-01-01 00:00:00+00', 'https://mistral.ai/technology/#pricing', '2026-01-01 00:00:00+00', true, 'standard'),
  ('qwen2.5-coder', 0.0000, 0.0000, 0.0000, 'USD', '2026-01-01 00:00:00+00', 'https://ollama.com', '2026-01-01 00:00:00+00', true, 'local_inference')
ON CONFLICT (model_id, effective_date) DO UPDATE SET
  input_price_per_million = EXCLUDED.input_price_per_million,
  output_price_per_million = EXCLUDED.output_price_per_million,
  cached_input_price_per_million = EXCLUDED.cached_input_price_per_million,
  currency = EXCLUDED.currency,
  source_url = EXCLUDED.source_url;

