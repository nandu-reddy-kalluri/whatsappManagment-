# Database Schema Design & Evolution

**Status:** Phase 0 Database Deliverable  
**Date:** 2026-11-08  
**Database:** Supabase PostgreSQL with `pgvector`, `pgcrypto`, and Row Level Security (RLS)

---

## 1. Schema Extension Philosophy

1. **Preserve Existing Migrations:** All 59 migrations in `supabase/migrations/` remain strictly immutable.
2. **Incremental Evolution:** New tables and columns will be introduced starting from migration `060_ai_agent_platform.sql`.
3. **Multi-Tenant Account Isolation:** Every new entity carries `account_id uuid references accounts(id) on delete cascade` and enables PostgreSQL Row Level Security (RLS).
4. **Referential Integrity:** Foreign keys, unique constraints, and check constraints are enforced at the DB level, not just in application code.

---

## 2. New Entities Specification (Starting from Migration 060)

### 2.1 AI Providers & Credentials
- **`ai_providers`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `account_id`: `uuid not null references accounts(id) on delete cascade`
  - `provider_key`: `text not null` (`openai`, `anthropic`, `google_gemini`, `deepseek`, `mistral`, `groq`, `together`, `ollama`)
  - `display_name`: `text not null`
  - `base_url`: `text` (for OpenAI-compatible endpoints)
  - `is_enabled`: `boolean not null default true`
  - `is_default`: `boolean not null default false`
  - `created_at` / `updated_at`: `timestamptz not null default now()`
  - Unique: `(account_id, provider_key, coalesce(base_url, ''))`

- **`ai_provider_credentials`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `provider_id`: `uuid not null references ai_providers(id) on delete cascade`
  - `account_id`: `uuid not null references accounts(id) on delete cascade`
  - `encrypted_api_key`: `text not null` (encrypted via AES-256-GCM)
  - `key_hint`: `text not null` (e.g. `sk-...abcd`)
  - `status`: `text not null default 'active'` (`active`, `revoked`, `invalid`)
  - `last_validated_at`: `timestamptz`

### 2.2 Model Catalog & Pricing
- **`model_catalog`**:
  - `id`: `text primary key` (e.g., `openai/gpt-4o`, `anthropic/claude-3-5-sonnet`)
  - `provider_key`: `text not null`
  - `model_name`: `text not null`
  - `category`: `text not null` (`general_chat`, `reasoning`, `coding`, `fast_lightweight`, `embedding`)
  - `context_window`: `integer not null`
  - `max_output_tokens`: `integer not null`
  - `supports_tools`: `boolean not null default true`
  - `supports_vision`: `boolean not null default false`
  - `supports_streaming`: `boolean not null default true`
  - `supports_structured_output`: `boolean not null default false`

- **`model_pricing`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `model_id`: `text not null references model_catalog(id) on delete cascade`
  - `input_price_per_million`: `numeric(10, 4) not null`
  - `output_price_per_million`: `numeric(10, 4) not null`
  - `cached_input_price_per_million`: `numeric(10, 4)`
  - `currency`: `text not null default 'USD'`
  - `effective_date`: `timestamptz not null default now()`

### 2.3 AI Agents & Versioning
- **`ai_agents`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `account_id`: `uuid not null references accounts(id) on delete cascade`
  - `name`: `text not null`
  - `description`: `text`
  - `avatar_url`: `text`
  - `category`: `text not null default 'custom'` (`support`, `sales`, `booking`, `custom`)
  - `status`: `text not null default 'draft'` (`draft`, `active`, `archived`)
  - `current_version_id`: `uuid` (points to `ai_agent_versions(id)`)
  - `created_at` / `updated_at`: `timestamptz not null default now()`

- **`ai_agent_versions`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `agent_id`: `uuid not null references ai_agents(id) on delete cascade`
  - `version_number`: `integer not null`
  - `system_prompt`: `text not null`
  - `model_id`: `text not null references model_catalog(id)`
  - `temperature`: `numeric(3, 2) not null default 0.70`
  - `max_tokens`: `integer not null default 1024`
  - `response_language`: `text not null default 'auto'` (`auto`, `en`, `te`, `hi`)
  - `memory_type`: `text not null default 'conversation'` (`none`, `conversation`, `session`, `persistent`)
  - `tools_config`: `jsonb not null default '[]'`
  - `created_at`: `timestamptz not null default now()`
  - Unique: `(agent_id, version_number)`

### 2.4 Knowledge Collections & Documents (RAG)
- **`knowledge_collections`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `account_id`: `uuid not null references accounts(id) on delete cascade`
  - `name`: `text not null`
  - `description`: `text`
  - `embedding_model`: `text not null default 'openai/text-embedding-3-small'`
  - `vector_dimension`: `integer not null default 1536`

- **`knowledge_documents`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `collection_id`: `uuid not null references knowledge_collections(id) on delete cascade`
  - `file_name`: `text not null`
  - `file_type`: `text not null` (`pdf`, `docx`, `csv`, `txt`, `md`)
  - `file_size`: `bigint not null`
  - `storage_path`: `text not null`
  - `status`: `text not null default 'pending'` (`pending`, `processing`, `indexed`, `failed`)
  - `error_message`: `text`

- **`knowledge_chunks`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `document_id`: `uuid not null references knowledge_documents(id) on delete cascade`
  - `collection_id`: `uuid not null references knowledge_collections(id) on delete cascade`
  - `chunk_index`: `integer not null`
  - `content`: `text not null`
  - `token_count`: `integer not null`
  - `embedding`: `vector(1536)`
  - `metadata`: `jsonb not null default '{}'`

### 2.5 Multi-Channel Connections
- **`channel_connections`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `account_id`: `uuid not null references accounts(id) on delete cascade`
  - `channel_type`: `text not null` (`whatsapp_cloud`, `baileys`, `telegram`)
  - `identifier`: `text not null` (phone number ID, bot user ID, or session ID)
  - `display_name`: `text not null`
  - `status`: `text not null default 'disconnected'` (`connected`, `disconnected`, `error`)
  - `assigned_agent_id`: `uuid references ai_agents(id)`
  - `config`: `jsonb not null default '{}'` (non-sensitive connection settings)

- **`telegram_configs`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `connection_id`: `uuid not null references channel_connections(id) on delete cascade`
  - `encrypted_bot_token`: `text not null`
  - `webhook_secret`: `text not null`

- **`baileys_sessions`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `connection_id`: `uuid not null references channel_connections(id) on delete cascade`
  - `session_name`: `text not null`
  - `auth_credentials`: `text not null` (encrypted session creds)
  - `qr_code`: `text` (temporary pairing string)
  - `status`: `text not null default 'initializing'`

### 2.6 Execution Traces & Cost Accounting
- **`agent_execution_traces`**:
  - `id`: `uuid primary key default gen_random_uuid()`
  - `account_id`: `uuid not null references accounts(id) on delete cascade`
  - `agent_id`: `uuid references ai_agents(id)`
  - `agent_version_id`: `uuid references ai_agent_versions(id)`
  - `conversation_id`: `uuid not null references conversations(id) on delete cascade`
  - `channel_type`: `text not null`
  - `model_id`: `text not null`
  - `input_tokens`: `integer not null`
  - `output_tokens`: `integer not null`
  - `cached_tokens`: `integer default 0`
  - `estimated_cost`: `numeric(10, 6) not null`
  - `latency_ms`: `integer not null`
  - `tools_invoked`: `jsonb default '[]'`
  - `retrieved_chunks`: `jsonb default '[]'`
  - `handoff_triggered`: `boolean default false`
  - `error_code`: `text`
  - `created_at`: `timestamptz not null default now()`

---
*Database Design approved for Phase 0*

