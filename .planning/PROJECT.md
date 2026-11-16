# Unified AI Agent Platform

## What This Is

A comprehensive, centralized AI Agent Platform built upon the WACRM foundation that unites AI model management, multi-agent creation, knowledge management (RAG), visual workflow automation, and multi-channel business communication (WhatsApp Cloud API, Baileys, Telegram) into a single, modular application.

## Core Value

Build once, configure properly, manage centrally, and extend continuously: execute and monitor reusable AI agents connected to multiple LLM providers, knowledge bases, and authorized tools across WhatsApp and Telegram.

## Business Context

- **Customer**: Developers, businesses, customer support teams, sales teams, agencies, and automation creators.
- **Revenue model**: Self-hosted / enterprise platform (commercial billing deferred to future versions).
- **Success metric**: Reliable end-to-end execution of AI agents across WhatsApp and Telegram with verifiable token cost tracking and zero duplicate messages.

## Requirements

### Validated

- ✓ Base WACRM Next.js 16 (App Router) + React 19 + Tailwind CSS v4 foundation — existing
- ✓ Supabase PostgreSQL with 59 migrations, Auth session management, and RLS — existing
- ✓ Official WhatsApp Business Cloud API integration (webhook, send, media mirror, templates) — existing
- ✓ CRM contacts, deal pipelines (Kanban), and broadcast campaign management — existing
- ✓ Basic single-agent AI reply draft and auto-reply with AES-256-GCM encrypted keys — existing
- ✓ Basic knowledge base chunking and pgvector semantic retrieval fallback — existing
- ✓ Visual drag-and-drop workflow canvas using @xyflow/react with backend engine — existing
- ✓ 158 passing Vitest unit and integration tests — existing

### Completed Milestone (v1.0)

- [x] **Phase 0: Repository Audit and Architecture** — Detailed module audit, architectural blocker resolution, provider abstraction selection, and milestone roadmap approval.
- [x] **Phase 1: Platform Foundation** — Unified navigation, shared UI layout, settings foundation, system health check, error handling, and structured logging.
- [x] **Phase 2: Provider Management and Model Hub** — Multi-provider BYOK (OpenAI, Anthropic, Gemini, Groq, Ollama, DeepSeek), credential encryption, model catalog, pricing, and side-by-side comparison playground.
- [x] **Phase 3: Agent Builder** — Multi-agent CRUD, prompt editor, model assignment, tool permissions, memory settings, multilingual configurations (EN/TE/HI), and agent playground.
- [x] **Phase 4: Central Agent Runtime** — Shared execution engine, agent/version resolution, conversation state, model routing, tool execution pipeline, prompt injection defense, and usage tracing.
- [x] **Phase 5: Knowledge and RAG** — Multi-format document parsing (PDF, DOCX, CSV, TXT, MD), collections, hybrid vector retrieval, source attribution, and evaluation dataset.
- [x] **Phase 6: Official WhatsApp Integration** — WhatsApp Cloud API adapter to Central Runtime, 24-hour service window enforcement, template fallback, voice note transcription pipeline, and human handoff.
- [x] **Phase 7: Telegram Integration** — Telegram Bot API adapter to Central Runtime, webhook configuration, media handling, and agent assignment.
- [x] **Phase 8: Baileys Experimental Integration** — Isolated long-lived worker, QR pairing, session persistence, reconnection lifecycle, and risk disclosure feature flag.
- [x] **Phase 9: Unified Inbox and CRM Enhancements** — Multi-channel inbox (WhatsApp + Telegram), customer profile cards, handoff status management, and operator notes.
- [x] **Phase 10: Workflow Builder** — React Flow visual builder extension with AI Agent nodes, conditional branching, persistent run states, and delayed job execution.
- [x] **Phase 11: Smart Model Routing and Advanced AI** — Dynamic routing policies (lowest cost, fastest latency, quality preference, capability match, fallback) and routing analytics.
- [x] **Phase 12: Analytics and Monitoring** — Granular token and cost accounting per model/agent/channel, operational execution tracing, and budget alert thresholds.
- [x] **Phase 13: Final Product Hardening** — End-to-end security audit, performance stress testing, regression validation, disaster recovery, and production readiness documentation.

### Out of Scope

- Public agent REST API for third-party consumption — deferred to post-v1
- Website JavaScript chat widget & embedding — deferred to post-v1
- External project SDK — deferred to post-v1
- Public agent deployment portal & marketplace — deferred to post-v1
- SaaS subscription billing & Stripe integration — deferred to post-v1
- Multi-tenant organization hierarchy management — deferred to post-v1

## Context

- **Source Codebase:** Starting from `https://github.com/ArnasDon/wacrm` (commit `c81299d`), a production-grade WhatsApp CRM with Next.js 16, Supabase, and Vitest.
- **Database:** Supabase PostgreSQL with `pgvector`, `pgcrypto`, and Row Level Security.
- **Security:** AES-256-GCM envelope encryption using `ENCRYPTION_KEY` outside the database; HMAC-SHA256 signature verification for webhooks.
- **GSD Orchestration:** Spec-driven, incremental delivery following the Master PRD v4.0.

## Constraints

- Preserve all existing working WACRM features without regressions.
- Do not introduce external SaaS authentication; utilize existing Supabase Auth and RLS.
- Dedicated worker process for long-running socket connections (Baileys), keeping Next.js request handlers stateless.
- Every conversation is pinned to an immutable agent version.

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Extend WACRM rather than build from scratch | WACRM provides working WhatsApp Cloud API, inbox, CRM, flows, and 158 tests | Approved in PRD |
| Use AES-256-GCM for credential encryption | Already implemented in `src/lib/whatsapp/encryption.ts` with NIST IV & AuthTag | Standardized across AI & channels |
| Maintain Central Agent Runtime | Prevents duplicating AI logic between inbox, webhooks, and visual workflows | Architectural cornerstone |
| Pin agent version to conversations | Guarantees predictable behavior and prevents mid-chat prompt drifts | Implemented in runtime design |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-11-08 after initialization*

