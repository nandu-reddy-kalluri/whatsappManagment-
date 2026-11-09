# Phase 2: Technical Research & Architectural Evaluation

**Phase:** 02-provider-management-and-model-hub  
**Status:** Completed  
**Author:** AI System Architect (Google Antigravity & GSD Core)  
**Date:** 2026-11-08  

---

## 1. Executive Summary

Phase 2 transitions the platform from a single-agent Bring-Your-Own-Key (BYOK) system to a multi-provider AI Connection & Model Hub. This research report evaluates existing code, SDK alternatives, database migrations, security requirements, database integrity constraints, Supabase CLI migration-first workflows, and UI architecture to guarantee safe, incremental implementation without breaking existing WACRM inbox and auto-reply workflows.

---

## 2. Audit of Existing WACRM AI Architecture

### 2.1 Existing Codebase Assets

1. **Native REST Adapters (`src/lib/ai/providers/`):**
   - `openai.ts`: Direct `fetch` to `https://api.openai.com/v1/chat/completions` using native `AbortSignal.timeout(timeoutMs)`.
   - `anthropic.ts`: Direct `fetch` to `https://api.anthropic.com/v1/messages` with `anthropic-version: 2023-06-01` and role normalization (`normalizeForAnthropic`).
   - `openai-compatible.ts`: Direct `fetch` to custom endpoints with strict SSRF defense via `isDeliverableUrl()` and `AI_PROVIDER_ALLOWED_PRIVATE_HOSTS` allowlist for local instances (Ollama, LM Studio).
   - `shared.ts`: `normalizeUsage()` handles varying token structures; `providerHttpError()` extracts provider error strings; `toNetworkError()` maps fetch timeouts to typed `AiError`.

2. **Credential Encryption (`src/lib/whatsapp/encryption.ts`):**
   - Uses Node.js `crypto` with `aes-256-gcm`.
   - Format: `<iv-hex>:<ciphertext-hex>:<authTag-hex>` with 12-byte IV and 16-byte auth tag.
   - Master key loaded securely via `process.env.ENCRYPTION_KEY`.

3. **Current Database Schema (`ai_configs` and `ai_usage_log`):**
   - Defined in migrations `029_ai_reply.sql`, `030_ai_knowledge.sql`, `033_ai_reply_polish.sql`, `046_ai_openai_compatible.sql`.
   - `ai_configs`: Single-row per account (`account_id uuid UNIQUE`), supports `provider IN ('openai', 'anthropic', 'openai_compatible')`.
   - `ai_usage_log`: Logs token usage per call with `mode IN ('auto_reply', 'draft')`.

---

## 3. Provider Abstraction Evaluation: Vercel AI SDK vs LiteLLM vs Modular Native Adapters

| Criteria | Vercel AI SDK (`ai`, `@ai-sdk/*`) | LiteLLM (Python Proxy) | Modular Native REST Adapters (Current) |
|---|---|---|---|
| **External Dependencies** | High (~6 new npm packages, heavy tree) | High (requires separate Python daemon) | **Zero (0 npm dependencies)** |
| **Architectural Fit** | Fits Next.js edge/serverless, but heavy | Foreign runtime (Python in TS codebase) | **100% native Next.js 16 & TypeScript** |
| **SSRF Protection** | Requires custom fetch wrappers | Proxy-level, less configurable | **Built-in `isDeliverableUrl` & host allowlist** |
| **Local Model Support** | Requires custom fetch config | Built-in | **Native (`http://localhost:11434` supported)** |
| **Bundle & Maintenance** | Frequent breaking changes & peer dep churn | Heavy devops overhead in production | **Zero churn, full direct API control** |
| **Existing Code Reuse** | Discards existing tested adapters | Discards existing tested adapters | **Reuses 100% of tested WACRM adapters** |

### Decision: Modular Native REST Adapters
We select **Modular Native REST Adapters**. 
- DeepSeek, Mistral, Groq, Together AI, and Ollama all implement the OpenAI Chat Completions API specification (`/chat/completions` or `/v1/chat/completions`). They will be powered directly by our hardened `openai-compatible.ts` engine.
- Google Gemini will be supported natively via Google's official REST API endpoint (`/v1beta/models/{model}:generateContent`).
- OpenAI and Anthropic continue using their battle-tested adapters.
- Total new npm packages required: **0**.

---

## 4. Provider Connection Testing Strategy (Zero-Token & Non-Billable)

To satisfy the strict constraint **"Avoid unnecessary billable API requests"**, provider connection testing must never generate tokens or bill the user's account.

| Provider | Validation Endpoint | HTTP Method | Auth Header | Billable Tokens |
|---|---|---|---|---|
| **OpenAI** | `https://api.openai.com/v1/models` | `GET` | `Authorization: Bearer <key>` | **0 tokens ($0.00)** |
| **Anthropic** | `https://api.anthropic.com/v1/models` | `GET` | `x-api-key: <key>`, `anthropic-version: 2023-06-01` | **0 tokens ($0.00)** |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/models?key=<key>` | `GET` | Query parameter `key` | **0 tokens ($0.00)** |
| **DeepSeek** | `https://api.deepseek.com/models` | `GET` | `Authorization: Bearer <key>` | **0 tokens ($0.00)** |
| **Groq** | `https://api.groq.com/openai/v1/models` | `GET` | `Authorization: Bearer <key>` | **0 tokens ($0.00)** |
| **Mistral** | `https://api.mistral.ai/v1/models` | `GET` | `Authorization: Bearer <key>` | **0 tokens ($0.00)** |
| **Together AI** | `https://api.together.xyz/v1/models` | `GET` | `Authorization: Bearer <key>` | **0 tokens ($0.00)** |
| **Ollama** | `<baseUrl>/api/tags` | `GET` | None | **0 tokens ($0.00)** |

All pings will enforce a strict `AbortSignal.timeout(4000)` (4 seconds).

---

## 5. Migration-First Database Design & Integrity Architecture (Migration 060)

Existing migrations 001–059 are strictly preserved. All Phase 2 schema additions are contained in `supabase/migrations/060_ai_providers_and_model_hub.sql`.

### 5.1 Database Integrity Hardening

1. **Provider Uniqueness when `base_url` is NULL:**
   - In SQL, standard `UNIQUE(account_id, provider_key, base_url)` treats `NULL != NULL`, allowing duplicate rows.
   - Hardened with dual partial unique indexes:
     - `uq_ai_providers_account_provider_null_base_url` WHERE `base_url IS NULL`
     - `uq_ai_providers_account_provider_custom_base_url` WHERE `base_url IS NOT NULL`
2. **Cross-Tenant Isolation on Credentials (Composite Foreign Key):**
   - `ai_providers` defines `CONSTRAINT uq_ai_providers_id_account UNIQUE (id, account_id)`.
   - `ai_provider_credentials` enforces `CONSTRAINT fk_ai_provider_credentials_provider_account FOREIGN KEY (provider_id, account_id) REFERENCES ai_providers(id, account_id) ON DELETE CASCADE`.
   - Guarantees at the database engine level that credentials cannot be linked to a provider from another account.
3. **Single Default Provider per Account:**
   - Enforced by partial unique index: `uq_ai_providers_single_default` WHERE `is_default = true`.
4. **Pricing History Preservation & View Resolution:**
   - `model_pricing` records are immutable with `(model_id, effective_date)` unique constraint.
   - `current_model_pricing` SQL view resolves the latest price where `effective_date <= now()`.
5. **Row Level Security (RLS):**
   - `ai_providers`: `SELECT` allowed for `is_account_member(account_id)`; mutations restricted to `is_account_member(account_id, 'admin')`.
   - `ai_provider_credentials`: All operations restricted to `is_account_member(account_id, 'admin')`. Client queries receive masked hints; plaintext keys are never returned.
   - `model_catalog` & `model_pricing`: `SELECT` open to all `authenticated` users; mutations prohibited for normal users.
6. **Automated Timestamps:**
   - Attached `set_ai_providers_updated_at` and `set_ai_provider_credentials_updated_at` triggers executing existing `update_updated_at_column()` from Migration 001.

---

## 6. Supabase CLI & Application Workflow

The repository is pre-configured with `supabase/config.toml` and tested via `.github/workflows/migrations.yml`.

### CLI Execution Workflow
1. **Tool Verification:** `npx supabase --version` (verified version 3.0.0).
2. **Reviewing Pending Migrations:**
   ```bash
   npx supabase migration list
   ```
3. **Local Database Verification:**
   ```bash
   npx supabase db start
   npx supabase db reset
   ```
4. **Remote Application (Upon Explicit User Approval):**
   ```bash
   npx supabase login
   npx supabase link --project-ref <project-id>
   npx supabase db push
   ```
5. **Schema-Only Backup Generation:**
   ```bash
   npx supabase db dump --schema-only -f supabase_schema_backup.sql
   ```
