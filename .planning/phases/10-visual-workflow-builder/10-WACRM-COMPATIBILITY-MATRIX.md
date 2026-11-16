# WACRM Phase 10 — Track A: WACRM Compatibility Matrix
**Component-by-Component Mapping, Architectural Alignment & Gap Resolution**

---

## 1. Overview

This document establishes the precise architectural and data model mapping between **Typebot** and **WACRM**, identifying what already exists in WACRM, what can be bridged directly, what must be adapted, and what is replaced.

---

## 2. Core Entity & Data Model Mapping

| Typebot Model (Prisma) | WACRM Model (Supabase PostgreSQL) | Mapping Strategy & Schema Reconciliation | Tenancy & Isolation Guardrails |
|---|---|---|---|
| **`Workspace`** | **`accounts`** | Direct 1:1 mapping. Every Typebot workspace is identified by WACRM's `account_id` (UUID). | All Typebot queries must filter by `workspaceId = account.id`. Enforce via RLS or Prisma middleware. |
| **`User`** | **`auth.users` & `account_members`** | Typebot user IDs map to Supabase `auth.users.id`. Roles (`owner`, `admin`, `agent`, `viewer`) derive from `account_members`. | Authorization checked via WACRM `is_account_member(account_id, role)`. |
| **`Typebot`** (Workflow definition) | **`flows` & `flow_nodes`** | **Hybrid / Extended:** Typebot stores entire JSON graph (`groups`, `events`, `variables`, `edges`, `theme`, `settings`) in JSONB columns. WACRM's `flows` table is extended to store the full Typebot definition JSONB alongside metadata. | Foreign key to `accounts(id)` on delete cascade. Unique on `(account_id, name)`. |
| **`Result`** (Execution run) | **`flow_runs`** | WACRM's `flow_runs` (`id`, `flow_id`, `account_id`, `contact_id`, `status`, `vars`, `step_count`) maps to Typebot's `Result` entity. | Partial unique index `idx_one_active_run_per_contact` guarantees single active run per customer. |
| **`Answer`** (Captured input values) | **`flow_runs.vars` & `flow_run_events`** | Captured answers are stored directly into `flow_runs.vars` JSONB and audited as append-only records in `flow_run_events`. | Audited for debugging and customer timeline tracking. |
| **`Credentials`** | **`ai_providers` & `whatsapp_configs`** | Typebot’s credentials table is bridged to WACRM’s AES-256-GCM encrypted credential stores (`ai_providers`, `telegram_configs`, etc.). | Zero plain-text API keys. Master key decryption via `src/lib/whatsapp/encryption.ts`. |
| **`CustomDomain`** | **WACRM Custom Domains (Phase 13)** | Typebot custom domain records managed via CNAME routing. | Reserved for future platform hardening; initially hosted on WACRM subpaths. |

---

## 3. Execution Engine & Runtime Compatibility

| Architectural Area | Typebot Out-of-the-Box | WACRM Baseline (Phases 0–9) | Track A Unified Architecture |
|---|---|---|---|
| **Runtime Architecture** | `@typebot.io/bot-engine` state machine walking groups and blocks sequentially. | `src/lib/flows/engine.ts` walking stored node graph. | **Typebot Engine Enhanced:** Use Typebot's engine for block stepping, condition evaluation, and variable injection, but dispatch messaging through WACRM channel adapters. |
| **Session Persistence** | Memory cache + PostgreSQL `Result` table. | PostgreSQL `flow_runs` with `status IN ('active', 'completed', 'handed_off', 'timed_out', 'failed')`. | **Unified PostgreSQL:** Persist run sessions in `flow_runs` with optimistic locking on `transition_seq` to prevent race conditions. |
| **Inbound Ingress** | HTTP POST from `apps/viewer` web widget. | Inbound webhooks from Meta WhatsApp Cloud API, Baileys WebSocket worker, and Telegram Bot API. | **Omnichannel Ingress Router:** Inbound messages normalize into a standard turn payload and wake the corresponding Typebot session. |
| **Interactive Components** | Web HTML buttons, dropdown lists, picture choices, date pickers. | Meta WhatsApp interactive buttons (up to 3) and list menus (up to 10 rows); Telegram inline keyboards. | **Channel Adapter Translation:** Typebot input blocks automatically compile to native WhatsApp/Telegram interactive payloads. |
| **AI Processing** | Basic OpenAI chat completions block via direct API call. | **Central Agent Runtime** (`src/lib/ai/runtime/engine.ts`) with multi-provider LLMs, pgvector RAG, tool execution, and guardrails. | **WACRM AI Advantage:** Replace direct OpenAI calls with `executeCentralAgentRuntime()`, giving workflows access to tools and knowledge collections. |
| **Human Handoff** | Webhook to external Chatwoot instance. | **Native Handoff State Machine** (`src/lib/inbox/handoff-state-machine.ts`) with row locks and timeline events. | **Native Integration:** Typebot handoff block calls `transitionConversationState('waiting_for_human')` directly. |

---

## 4. Frontend & User Experience Compatibility

| Frontend Domain | Typebot Implementation | WACRM Implementation | Track A Integration Strategy |
|---|---|---|---|
| **Framework** | Next.js (mix of Pages and App router), React, Tailwind CSS. | Next.js 16 (App Router), React 19, Tailwind CSS, Shadcn UI. | Mount Typebot Builder inside WACRM layout under `/flows/[id]/edit`. Ensure CSS namespace isolation. |
| **Canvas Engine** | `@xyflow/react` (React Flow) with custom group nodes. | `@xyflow/react` v12 already installed in WACRM. | Direct canvas component alignment. Reuse WACRM’s theme tokens. |
| **State Management** | Context API, custom hooks, and Zod schemas. | React Context (`useFlowEditor`), Server Actions, SWR/TanStack. | Unified editor context bridging WACRM flow metadata and Typebot graph JSON. |
| **Navigation & Shell** | Standalone Typebot header, sidebar, and dashboard. | WACRM Modular App Shell (`src/components/layout/`). | Strip Typebot standalone chrome; render inside WACRM dashboard layout with breadcrumb navigation. |

---

## 5. Security & Multi-Tenancy Compatibility

| Security Concern | Typebot Model | WACRM Standard | Resolution in Track A |
|---|---|---|---|
| **Tenant Isolation** | Workspace ID column on Prisma models. | Supabase PostgreSQL Row Level Security (RLS) via `is_account_member()`. | Enforce compound tenant keys (`account_id`) on every query; maintain RLS policies on all underlying tables. |
| **Authentication** | NextAuth.js with JWT session cookies. | Supabase Auth (`@supabase/ssr`) with HTTP-only cookies and Bearer tokens. | Auth Bridge: Generate a trusted session token from Supabase JWT when entering the Typebot builder. |
| **SSRF Defenses** | Standard HTTP fetch in webhook blocks. | Comprehensive anti-SSRF validator (`src/lib/webhooks/ssrf.ts`) blocking loopback, private RFC-1918 IPs, and cloud metadata (169.254.169.254). | All Typebot HTTP blocks route through WACRM's `isDeliverableUrl()` check before dispatch. |
| **Secrets Storage** | Encrypted credentials table in Prisma. | AES-256-GCM encryption with IV authentication tags in `src/lib/whatsapp/encryption.ts`. | Consolidate secrets in WACRM's encrypted stores; inject decrypted keys into runtime only in-memory. |

---

## 6. Summary: Compatibility Verdict

WACRM and Typebot share an exceptionally high degree of architectural synergy:
- Both utilize **TypeScript**, **Next.js**, **React**, and **PostgreSQL**.
- Both already utilize **`@xyflow/react`** for canvas rendering.
- Both model workflows as state machines with conversational pause-and-resume semantics.

The primary differences lie in **data access layers** (Prisma vs. Supabase RLS), **authentication** (NextAuth vs. Supabase Auth), and **channels** (Web-only vs. Omnichannel). These differences are completely resolvable via our proposed **Hybrid Architecture**, detailed in `10-INTEGRATION-ARCHITECTURE.md`.

