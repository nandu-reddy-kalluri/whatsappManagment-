# System Architecture & Technical Decisions

**Status:** Phase 0 Architecture Deliverable  
**Date:** 2026-11-08  
**Repository Baseline:** WACRM (`https://github.com/ArnasDon/wacrm`)

---

## 1. Architectural Philosophy

The Unified AI Agent Platform adopts a modular, service-oriented architecture centered around a **Central AI Agent Runtime**. 

Key principles:
1. **Extend WACRM:** Do not rewrite or duplicate working features (WhatsApp Cloud API, CRM contacts, Kanban pipelines, `@xyflow/react` flows, and 158 passing Vitest tests are reused directly).
2. **Centralized Agent Execution:** Channels (WhatsApp Cloud API, Baileys, Telegram) and automations (Flows) never invoke AI models directly; all execution passes through the Central Agent Runtime.
3. **Stateless Web Services with Isolated Workers:** Next.js Route Handlers remain stateless and fast. Persistent socket connections (Baileys) and long-running jobs run in a dedicated background worker.
4. **Defense in Depth:** Zero-trust approach to customer inputs, external webhooks, and tool outputs.

---

## 2. Central Agent Runtime Pipeline

```
Inbound Channel Event (WhatsApp Cloud / Baileys / Telegram / Workflow Node)
  │
  ▼
[Channel Adapter] ──► Validates payload & maps to unified Conversation Turn
  │
  ▼
[Conversation Resolver] ──► Loads conversation state & retrieves pinned Agent Version
  │
  ▼
[Context & Memory Manager] ──► Gathers recent history, session memory, customer CRM profile
  │
  ▼
[Knowledge Retrieval (RAG)] ──► pgvector similarity search against assigned Collections
  │
  ▼
[Model Router / Policy] ──► Resolves active model (Fixed, Cost-Optimized, or Fallback)
  │
  ▼
[Prompt Assembler & Injection Guard] ──► Isolates system instructions from untrusted data
  │
  ▼
[Model Invocation] ──► Unified Provider Layer (OpenAI, Anthropic, Gemini, Groq, Ollama)
  │
  ▼
[Tool Calling Pipeline] ──► Server-side schema validation & permission enforcement
  │
  ▼
[Response Validator & Sentinel Parser] ──► Strips handoff markers, formats channel message
  │
  ▼
[Usage & Cost Recorder] ──► Increments tokens, calculates estimated cost, writes ai_usage_log
  │
  ▼
[Channel Outbound Adapter] ──► Dispatches response to Meta API, Telegram, or Flow Engine
```

---

## 3. Resolution of Open Architectural Decisions (PRD Section 31)

### ADR-01: AI Provider Abstraction Strategy
- **Decision:** Use a **Modular Native Adapter Layer with Vercel AI SDK Core compatibility**.
- **Rationale:** WACRM already has lightweight, well-tested native adapters for OpenAI, Anthropic, and generic OpenAI-compatible endpoints (`src/lib/ai/providers/`). Rather than wrapping everything in heavyweight external proxies (like LiteLLM proxy), a unified internal interface (`AiProviderAdapter`) supports streaming, structured tool calling, and multimodal inputs directly, while maintaining zero overhead and native SDK capabilities.
- **Supported Initial Providers:** OpenAI, Anthropic, Google Gemini (REST/SDK), DeepSeek, Mistral, Groq, Together AI, and local Ollama.

### ADR-02: Visual Workflow Engine Architecture
- **Decision:** **Extend WACRM's existing `@xyflow/react` and backend flow runner (`src/lib/flows/engine.ts`)**.
- **Rationale:** WACRM already includes `@xyflow/react: ^12.12.0`, Dagre auto-layout, node configuration panels, and a robust server-side execution engine (`advanceFlowRun`) with 14 dedicated test suites. Building a new workflow engine from scratch would violate PRD Section 3.3. We add a new `ai_agent` node type and logic nodes to the existing engine, routing AI execution directly to the Central Agent Runtime.

### ADR-03: Credential Encryption & Key Management
- **Decision:** Standardize on WACRM's existing **AES-256-GCM authenticated envelope encryption** in `src/lib/whatsapp/encryption.ts`.
- **Rationale:** Already implemented with 12-byte random IVs and 16-byte authentication tags. Protects against bit-flipping attacks. The `ENCRYPTION_KEY` (64 hex characters = 32 bytes) is stored strictly in environment variables and never exposed to the client or written to the database.

### ADR-04: Knowledge Base & Vector Dimensions
- **Decision:** Standardize on **1536 dimensions using `pgvector`** (compatible with OpenAI `text-embedding-3-small` and open-source models).
- **Rationale:** `supabase/migrations/030_ai_knowledge.sql` already establishes `vector(1536)` in Supabase. Multi-format document parsing (PDF, DOCX, CSV, TXT, MD) will feed a chunking service that populates these embeddings with collection scoping.

### ADR-05: Baileys Background Worker Architecture
- **Decision:** **Dedicated Node.js worker process (`worker/baileys-worker.ts`) separate from Next.js**.
- **Rationale:** Next.js Route Handlers are serverless and stateless. Baileys requires a continuous WebSocket connection and event loop to maintain session handshake. The worker communicates with Supabase for session credential persistence and dispatches inbound messages to the Central Agent Runtime via internal API routes. Gated behind a risk disclosure feature flag.

### ADR-06: Agent Version Pinning
- **Decision:** **Pin immutable `agent_version_id` to each conversation at creation time**.
- **Rationale:** Changing system prompts or tool sets mid-conversation can cause erratic LLM behavior or break conversation flow. Subsequent messages in that conversation use the pinned version. Upgrading an existing conversation requires an explicit operator migration action.

### ADR-07: WhatsApp 24-Hour Messaging Window Enforcement
- **Decision:** Pre-send check against the last inbound customer timestamp in `conversations.last_message_at`.
- **Rationale:** Meta Cloud API charges or fails freeform messages sent outside the 24-hour customer service window. If outside the window, freeform replies are blocked and the UI prompts the operator to select an approved message template.

### ADR-08: Local Webhook Tunneling
- **Decision:** Support **Cloudflare Tunnel (`cloudflared`) or ngrok** for local development.
- **Rationale:** Meta Cloud API and Telegram require publicly accessible HTTPS webhook endpoints. The tunnel terminates at the local server, exposing only `/api/whatsapp/webhook` and `/api/telegram/webhook`.

---
*System Architecture approved for Phase 0*

