# Module Reuse and Feature Mapping

**Status:** Phase 0 Deliverable  
**Date:** 2026-11-08  
**Starting Repository:** `https://github.com/ArnasDon/wacrm` (Commit `c81299d`)

---

## 1. Module Classification & Reuse Strategy

As mandated by PRD Section 3.3, every existing module has been inspected and classified into:
- **Reuse without changes**
- **Reuse with improvements**
- **Refactor**
- **Replace only when justified**
- **Build new**

| PRD Module | Existing Codebase Analog | Classification | Reuse Strategy & Notes |
|---|---|---|---|
| **Module 01: Platform Dashboard** | `src/app/(dashboard)/dashboard/`, `src/components/dashboard/` | **Reuse with improvements** | WACRM has conversation & message metrics via `059_dashboard_overview.sql`. Extend with AI token metrics, estimated cost counters, and system health status cards. |
| **Module 02: AI Provider Management** | `src/lib/ai/config.ts`, `src/lib/whatsapp/encryption.ts` | **Reuse with improvements** | WACRM currently stores a single key in `ai_reply_config` encrypted via AES-256-GCM. Generalize into multi-provider storage (`model_providers` table) preserving the authenticated encryption pipeline. |
| **Module 03: AI Model Hub** | None | **Build new** | Build searchable model catalog, capability filters, and timestamped token pricing database. |
| **Module 04: Model Comparison & Playground** | `src/components/agents/ai-playground.tsx`, `src/app/api/ai/playground/` | **Reuse with improvements** | Existing playground tests single-turn prompts against the configured model. Extend to multi-model side-by-side execution with latency/token comparison. |
| **Module 05: Smart Model Router** | None | **Build new** | Policy-based model router (lowest cost, fastest latency, quality tier, capability match, fallback). |
| **Module 06: AI Agent Builder** | `src/app/(dashboard)/agents/page.tsx` | **Build new / Replace single-bot** | WACRM's single-agent setup page will be replaced by a full multi-agent builder with avatars, templates, system prompt editor, tool permissions, and language settings. |
| **Module 07: Central AI Agent Runtime** | `src/lib/ai/generate.ts`, `src/lib/ai/auto-reply.ts` | **Refactor & Centralize** | Upgrade `generateReply` into the central execution pipeline: agent version resolver, conversation resolver, memory, tool runner, prompt injection defense, and usage tracing. |
| **Module 08: Agent Memory & Context** | `src/lib/ai/context.ts` | **Reuse with improvements** | WACRM formats recent chat messages (`fetchRecentContext`). Extend with session memory, summary compaction, and persistent customer memory. |
| **Module 09: Knowledge Base & RAG** | `src/lib/ai/knowledge.ts`, `src/lib/ai/embeddings.ts`, `030_ai_knowledge.sql` | **Reuse with improvements** | Existing schema has `ai_knowledge_snippets` with pgvector (`vector(1536)`). Extend to support multi-format document upload (PDF, DOCX, CSV, TXT, MD), collections, and hybrid search. |
| **Module 10.1: Official WhatsApp Cloud API** | `src/app/api/whatsapp/`, `src/lib/whatsapp/` | **Reuse without changes / Adapt to Runtime** | Existing Meta Graph API client, HMAC-SHA256 signature verification, media mirroring, and template synchronization are rock solid (158 passing tests). Connect inbound events to Central Runtime and add 24-hour window enforcement. |
| **Module 10.2: Baileys WhatsApp Web** | None | **Build new (Dedicated worker)** | Optional experimental worker process for QR pairing and socket lifecycle. Gated behind a risk disclosure feature flag. |
| **Module 11: Telegram Integration** | None | **Build new** | Telegram Bot API adapter connecting inbound webhooks directly to Central Agent Runtime. |
| **Module 12: Unified Inbox** | `src/app/(dashboard)/inbox/`, `src/components/inbox/` | **Reuse with improvements** | WACRM has a full real-time WhatsApp inbox. Extend conversation list to show channel badges (WhatsApp Cloud, Baileys, Telegram), AI status indicators, and human handoff states. |
| **Module 13: CRM** | `src/app/(dashboard)/contacts/`, `src/app/(dashboard)/pipelines/` | **Reuse without changes** | Full CRM contact management, custom fields, tags, and Kanban sales pipelines already implemented with Supabase RLS. |
| **Module 14: Visual Workflow Builder** | `src/app/(dashboard)/flows/`, `src/lib/flows/` | **Reuse with improvements** | WACRM already has `@xyflow/react` and a backend engine (`src/lib/flows/engine.ts`). Add AI Agent nodes that invoke the Central Agent Runtime. |
| **Module 15: Unified Integrations** | `src/app/(dashboard)/settings/` | **Reuse with improvements** | Centralize API keys, webhooks, WhatsApp, Telegram, and AI settings into one unified panel. |
| **Module 16: Analytics & Cost Management** | `src/lib/ai/usage.ts`, `ai_usage_log` table | **Reuse with improvements** | WACRM logs tokens to `ai_usage_log`. Add granular cost estimation per model, agent, and channel with budget thresholds. |
| **Module 17: System Monitoring** | None | **Build new** | Execution tracing waterfall, correlation IDs, and background job health logs. |
| **Module 18: Settings & Security** | `src/lib/whatsapp/encryption.ts`, `src/middleware.ts` | **Reuse without changes** | Authenticated AES-256-GCM encryption, secure session cookie refreshing, and Supabase RLS policies are preserved as the security baseline. |

---
*Feature Mapping verified on 2026-11-08*

