---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# External Integrations

**Analysis Date:** 2026-11-08

## Overview

The WACRM application integrates with WhatsApp via Meta Cloud API, Supabase (Auth, PostgreSQL DB, Storage), AI LLM providers, and external webhooks.

## WhatsApp Integration (Official Meta Cloud API)

**Connection Type:**
- Official Meta WhatsApp Business Cloud API (Graph API v21.0/v22.0)
- Inbound webhook endpoint: `POST /api/whatsapp/webhook`
- Webhook verification: `GET /api/whatsapp/webhook` (hub.challenge / hub.verify_token)
- Outbound messaging: `POST /api/whatsapp/send`, `POST /api/whatsapp/broadcast`
- Template synchronization: `POST /api/whatsapp/templates/sync`, `POST /api/whatsapp/templates/submit`
- Media proxy and mirroring: `GET /api/whatsapp/media/[mediaId]`, mirrored into Supabase `chat-media` bucket.

**Authentication & Security:**
- System User Permanent Access Token encrypted at rest via AES-256-GCM using `ENCRYPTION_KEY`.
- Webhook requests verified with HMAC-SHA256 signature using `META_APP_SECRET` (`X-Hub-Signature-256` header).
- Multi-WABA support: supports multiple App Secrets separated by commas for multi-tenant accounts (`docs/multi-waba.md`).

## Database & Authentication (Supabase)

**Authentication:**
- Supabase Auth (email/password, magic links, invitation flow).
- Session cookie synchronization handled via `@supabase/ssr` in `src/middleware.ts` and `src/lib/supabase/server.ts`.
- Role-based authorization: `owner`, `admin`, `member`, `viewer` enforced at application and PostgreSQL RLS levels.

**PostgreSQL Database:**
- Managed PostgreSQL with Row Level Security (RLS) enabled on all CRM and communication tables.
- Vector search support via `pgvector` extension for semantic knowledge retrieval (`supabase/migrations/030_ai_knowledge.sql`).
- Over 50 incremental migrations managing schemas, constraints, RPC helper functions, and triggers.

**Storage Buckets:**
- `profile-avatars`: User and contact avatars.
- `chat-media`: Inbound and outbound WhatsApp media files (images, audio, videos, documents).
- `flow-media`: Media attached to visual flow nodes.
- `ai-knowledge`: Uploaded documents for RAG processing.

## AI Providers (Current Implementation)

**Existing Providers:**
- **OpenAI:** Native integration for chat completion (`gpt-4o`, `gpt-4o-mini`, etc.) and embeddings (`text-embedding-3-small`).
- **Anthropic:** Native integration for Claude models (`claude-3-5-sonnet`, `claude-3-haiku`, etc.).
- **OpenAI-Compatible:** Flexible endpoint support (`base_url` + `api_key`) supporting local servers (Ollama, vLLM) and aggregators (OpenRouter, Groq, Together AI).

**Credential Storage:**
- AES-256-GCM encrypted in `ai_reply_config` table.
- Plaintext API keys are never returned to client components (masked or omitted).

**Execution Surfaces:**
- In-conversation AI reply draft assistant (`POST /api/ai/draft`).
- Automated inbound reply bot with handoff detection (`POST /api/ai/autoreply/[conversationId]`).
- Interactive testing playground (`POST /api/ai/playground`).
- Knowledge base vector indexing and retrieval (`POST /api/ai/knowledge/reindex`).

## Model Context Protocol (MCP)

**MCP Server:**
- Standalone MCP server located in `mcp-server/`.
- Exposes tools to AI assistants: read contacts/conversations/templates, send WhatsApp messages, schedule broadcasts.
- Connects to WACRM via internal API keys (`/api/v1`).

## Webhooks & Public API

**Inbound Webhooks:**
- WhatsApp Cloud API webhook (`/api/whatsapp/webhook`).

**Outbound Webhooks:**
- Customer webhook notifications for CRM events (contact created, message received, deal updated) managed via `webhook_endpoints` table.

**Public REST API:**
- Versioned public API under `/api/v1` for external system integrations, protected by hashed API tokens (`src/lib/api-keys/`).

---
*Integrations analysis: 2026-11-08*
