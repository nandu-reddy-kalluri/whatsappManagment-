---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# Architecture

**Analysis Date:** 2026-11-08

## Pattern Overview

**Overall:** Modular Full-Stack Next.js (App Router) with Serverless Route Handlers and Supabase BaaS (PostgreSQL + Auth + Storage).

**Key Characteristics:**
- **Shared Application Services:** Clean separation between presentation components (`src/components/`), server Route Handlers (`src/app/api/`), and reusable business domains (`src/lib/`).
- **Defense in Depth & RLS:** All database entities enforce PostgreSQL Row Level Security (RLS) linked to `account_id` and Supabase `auth.uid()`, backed by server-side RPC functions.
- **Stateless Execution with DB Event Integrity:** Webhook ingestion, broadcast scheduling, and flow automations use optimistic locks and transactional state tracking to avoid race conditions.

## Layers

**1. Presentation Layer (`src/app/(dashboard)/`, `src/components/`):**
- Purpose: Responsive UI for CRM, inbox, visual flow builder, agent settings, and analytics.
- Tech: React 19 Server & Client Components, Tailwind CSS v4, Lucide icons, XYFlow canvas, Recharts.
- Uses: Next.js Server Actions and client-side `fetch` calls to internal API routes.

**2. Routing & Middleware Layer (`src/middleware.ts`, `src/app/api/`):**
- Purpose: Request authentication, session token rotation, route guarding, and input validation.
- Validates: Cookies, HMAC signatures (WhatsApp webhooks), Bearer tokens (v1 API keys).

**3. Domain Service Layer (`src/lib/`):**
- Purpose: Encapsulates business logic, external API adapters, encryption, and engines.
- Domains:
  - `src/lib/ai/`: Provider adapters (OpenAI, Anthropic, OpenAI-compatible), prompt synthesis, knowledge chunking, embeddings, usage tracking, and human handoff detection.
  - `src/lib/whatsapp/`: Meta Graph API client, payload formatting, media upload/download, webhook parsing, HMAC verification, and token encryption.
  - `src/lib/flows/`: Visual workflow graph validation, node execution engine, timeout handling, and run-state transitions.
  - `src/lib/automations/`: Event-driven trigger/action automation runner.
  - `src/lib/contacts/` & `src/lib/conversations/`: Contact and messaging domain operations.

**4. Data Access Layer (`src/lib/supabase/`):**
- Purpose: Supabase client factories (`createClient` for user sessions, `createAdminClient` for service-role bypass in secure server contexts).

**5. Database & Storage Layer (`supabase/`):**
- Purpose: PostgreSQL 15+ with extensions (`pgcrypto`, `pgvector`, `uuid-ossp`), triggers, tables, and Storage buckets.

## Data Flow

### 1. Inbound WhatsApp Message Flow
```
Meta Webhook POST
  → src/middleware.ts (passes through API)
  → src/app/api/whatsapp/webhook/route.ts
      • HMAC signature verification with META_APP_SECRET
      • Parse message types (text, media, interactive, status)
      • Deduplicate wamid
  → DB: Insert into messages table
  → Check Automations / Flows triggers
  → Check AI Auto-Reply configuration
      • If active & within threshold:
          → Load AI Config (decrypt key)
          → Retrieve knowledge via pgvector similarity search
          → Invoke AI Provider (OpenAI / Anthropic / compatible)
          → Detect if model output requests human handoff
          → Send reply via Meta Cloud API or assign to operator
```

### 2. Visual Flow Execution Flow
```
Customer triggers flow (inbound keyword / button click / automation)
  → src/lib/flows/engine.ts: advanceFlowRun()
  → Evaluates active node in flow graph
  → If SendMessage / SendButtons: dispatch via Meta Graph API
  → Record event in flow_run_events
  → Wait for user response or auto-advance
```

## Key Abstractions

- **`AiConfig` & `AiProvider` (`src/lib/ai/types.ts`):** Normalized interface across LLM providers, abstracting key differences between OpenAI and Anthropic.
- **`FlowNodeConfig` (`src/lib/flows/types.ts`):** Discriminated union modeling graph nodes (Start, SendMessage, SendButtons, SendList, Media, etc.).
- **`decrypt` / `encrypt` (`src/lib/whatsapp/encryption.ts`):** Application-level envelope encryption using AES-256-GCM.
- **`pagedQuery` (`src/lib/supabase/paged-query.ts`):** Standard cursor/offset database pagination utility.

## Entry Points

- Web UI: `src/app/(dashboard)/layout.tsx` (Dashboard layout with sidebar navigation).
- Webhook Ingestion: `src/app/api/whatsapp/webhook/route.ts` (Meta webhook).
- Cron / Worker trigger: `src/app/api/automations/cron/route.ts` (Drains pending delays/wait steps).
- Public REST API: `src/app/api/v1/` (Secured via API keys).

## Error Handling & Reliability

- **`AiError`:** Strongly typed error domain with HTTP status codes and machine-readable failure reasons.
- **Deduplication:** Inbound WhatsApp messages check existing `wamid` to prevent duplicate processing from webhook retries.
- **Decryption Failures:** Corrupt or mismatched encryption keys fail safely and downgrade without taking down the entire service.

---
*Architecture analysis: 2026-11-08*
