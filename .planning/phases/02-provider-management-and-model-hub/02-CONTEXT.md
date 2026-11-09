# Phase 2: Provider Management and Model Hub - Context

**Gathered:** 2026-11-08  
**Status:** Ready for planning  

<domain>
## Phase Boundary

Phase 2 establishes the centralized AI Provider Management and Model Hub. It enables accounts to connect, encrypt, validate, and manage credentials across 8 AI providers (OpenAI, Anthropic, Google Gemini, DeepSeek, Mistral, Groq, Together AI, and Ollama), explore a searchable Model Catalog with context window limits and token pricing, and run empirical tests in a single-model Playground and side-by-side Model Comparison engine.

All schema changes follow a strict migration-first database development strategy via `supabase/migrations/060_ai_providers_and_model_hub.sql` for reproducible deployment via Supabase CLI (`supabase db push`).

Full Agent Runtime, workflow orchestration, and tool execution are explicitly reserved for subsequent phases (Phase 3: Agent Builder, Phase 4: Central Runtime, Phase 10: Workflows).
</domain>

<decisions>
## Implementation Decisions

### Migration-First Database Development & Integrity
- **D-01: Migration 060 as Pure Extension Point**: All Phase 2 schema extensions live in `supabase/migrations/060_ai_providers_and_model_hub.sql`. Previous migrations 001–059 are untouched.
- **D-02: Base URL Nullability Handling**: Dual partial unique indexes on `ai_providers` guarantee uniqueness when `base_url IS NULL` and when `base_url IS NOT NULL`.
- **D-03: Composite Foreign Key Isolation**: `ai_provider_credentials` enforces `(provider_id, account_id) REFERENCES ai_providers(id, account_id)` ensuring a credential can only reference a provider belonging to the exact same account.
- **D-04: Single Default Provider**: Partial unique index on `ai_providers(account_id) WHERE is_default = true` guarantees at most one default provider per account.
- **D-05: Historical Pricing Preservation**: `model_pricing` maintains history with `(model_id, effective_date)` unique constraint; `current_model_pricing` view exposes the current rate.
- **D-06: Strict Role-Based RLS**: `ai_providers` read by `viewer+`, mutated by `admin+`. `ai_provider_credentials` strictly restricted to `admin+`. Global catalogs read-only for `authenticated`.

### Provider Architecture & Abstraction
- **D-07: Modular Native REST Adapters**: Zero external npm dependencies. Reuses and extends native fetch adapters in `src/lib/ai/providers/` (`openai.ts`, `anthropic.ts`, `openai-compatible.ts`).
- **D-08: Multi-Provider Coverage**: 8 supported providers: OpenAI, Anthropic, Google Gemini (native REST), DeepSeek, Mistral, Groq, Together AI, and Ollama (the last 5 powered via `openai-compatible.ts`).
- **D-09: Zero-Token Non-Billable Validation**: Provider credential validation tests hit model listing endpoints (`/v1/models`, `/api/tags`) with an enforced 4-second timeout without generating completion tokens.

### Security & Continuity
- **D-10: AES-256-GCM Encryption**: All provider API keys encrypted at rest via existing `encrypt()` in `@/lib/whatsapp/encryption.ts`.
- **D-11: Zero Credential Exposure**: Plaintext keys are never returned by API endpoints or logged in structured logs. API responses return masked key hints (e.g. `sk-...4a2b`).
- **D-12: Auto-Reply & BYOK Continuity**: Existing single-agent `ai_configs` and `ai_usage_log` tables continue to serve WhatsApp inbox drafting and automated replies without regression.
</decisions>

<specifics>
## Specific Requirements Mapping
- **PROV-01**: Centralized AI provider management supporting OpenAI, Anthropic, Google Gemini, DeepSeek, Mistral, Groq, Together AI, and Ollama.
- **PROV-02**: Server-side AES-256-GCM credential encryption, migration-first database schema, and connection testing for each provider.
- **MODL-01**: Searchable Model Catalog with capability filtering (context window, tool calling, vision, reasoning).
- **MODL-02**: Timestamped pricing database for input, output, and cached tokens.
- **MODL-03**: Side-by-side Model Comparison tool with latency, cost, and output comparison.
- **MODL-04**: Model Playground supporting temperature, max tokens, streaming, and execution parameters.
</specifics>
