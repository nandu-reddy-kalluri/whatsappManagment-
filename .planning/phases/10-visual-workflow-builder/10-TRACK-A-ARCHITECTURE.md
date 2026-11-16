# WACRM Phase 10 — Track A: Full Typebot Integration Architecture
**High-Level System Design & Strategic Integration Overview**

---

## 1. Executive Summary

**Track A: Full Typebot Integration** represents an ambitious, enterprise-grade architectural strategy to integrate the full **Typebot** platform (`apps/builder`, `apps/viewer`, `packages/bot-engine`, `packages/schemas`, `packages/forge`) into the **WACRM** omnichannel communications ecosystem.

Instead of building a simplified, stripped-down visual builder, Track A delivers **100% feature parity** with Typebot's latest production capabilities (Block-in-Group visual canvas, complex branching, variables, client/server execution, multi-format embeds, native Forge integrations, theme styling, and analytics) while elevating the platform with WACRM’s enterprise foundations:
1. **Central Agent Runtime Integration:** Replacing or augmenting basic OpenAI integration blocks with WACRM’s ReAct agent runtime (`src/lib/ai/runtime/engine.ts`), granting workflow steps immediate access to multi-provider LLMs, pgvector RAG document collections, anti-SSRF tool execution, and conversation memory.
2. **Omnichannel Ingress & Egress:** Extending Typebot’s web-centric execution engine to support bi-directional conversations over official WhatsApp Cloud API, Baileys experimental WhatsApp web sockets, and Telegram Bot API.
3. **Unified CRM & Collaboration:** Seamless bidirectional binding with WACRM’s CRM tables (`contacts`, `contact_tags`, `contact_custom_values`, `deals`), customer timeline events (`contact_timeline_events`), and collaborative human handoff state machine (`ai_active`, `waiting_for_human`, `human_active`, `resolved`).
4. **Unified WACRM Identity & Multi-Tenancy:** Bridging Typebot workspaces to WACRM account tenancy (`account_id`), enforcing Supabase PostgreSQL security, and unifying the user navigation under the WACRM product shell.

---

## 2. Strategic Rationale & Architectural Principles

### 2.1 Why Full Integration?
- **Speed to Market:** Typebot represents over four years of specialized engineering on visual conversational interfaces, drag-and-drop ergonomics, variable reactivity, and rich interactive blocks.
- **Enterprise Power:** Users gain access to advanced logic (regular expressions, dynamic JS evaluation, webhooks, code execution, Google Sheets, Make/Zapier, Stripe, analytics tables) without WACRM having to re-invent every single visual block from scratch.
- **Unified Branding:** The builder, dashboard, and viewer are cohesive, professional, and branded under WACRM.

### 2.2 Core Architectural Principles
1. **Zero Degradation of WACRM Baseline:** Completed functionality from Phases 0–9 (Unified Inbox, Central Agent Runtime, RAG, WhatsApp, Telegram, Baileys) must remain 100% operational with zero regressions.
2. **Decoupled Yet Integrated:** Typebot components are organized into dedicated workspace packages / services to prevent Prisma/NextAuth dependencies from corrupting WACRM’s native Supabase client or Next.js App Router conventions.
3. **Strict Tenancy Enforcement:** Every Typebot workspace must map 1:1 to a WACRM `account_id`. No cross-tenant data leakage is permitted.
4. **Mandatory Licensing Gate:** Because Typebot is governed by the **Functional Source License (FSL-1.1-Apache-2.0)**, source ingestion and commercial distribution are strictly conditioned upon obtaining a commercial license or relicensing agreement from the licensor.

---

## 3. System Topology & Architectural Blueprint

```mermaid
flowchart TD
    subgraph WACRM_Frontend["WACRM Unified Frontend (Next.js 16 App Router)"]
        Nav["Shared Platform Navigation (/dashboard)"]
        InboxUI["Collaborative Unified Inbox (/inbox)"]
        CRMUI["CRM & Contacts (/contacts, /pipelines)"]
        AgentUI["Agent Builder & RAG (/agents, /knowledge)"]
        BuilderMount["Workflow Builder Shell (/flows/[id]/edit)"]
    end

    subgraph Typebot_Subsystem["Typebot Engine Subsystem"]
        TB_Builder["Typebot Builder UI (Next.js / @xyflow/react)"]
        TB_Schemas["@typebot.io/schemas (Zod Models)"]
        TB_Engine["@typebot.io/bot-engine (State Machine)"]
        TB_Forge["@typebot.io/forge (Integrations Framework)"]
        TB_Viewer["Typebot Viewer / Web Embed Service"]
    end

    subgraph WACRM_Core_Backend["WACRM Core Backend & Runtime"]
        AuthBridge["Auth & Tenancy Bridge (Supabase JWT <-> Typebot Session)"]
        CentralRuntime["Central Agent Runtime (src/lib/ai/runtime/engine.ts)"]
        ChannelAdapters["Channel Ingress Adapters (WhatsApp, Telegram, Baileys)"]
        HandoffEngine["Human Handoff State Machine (src/lib/inbox/handoff-state-machine.ts)"]
        TimelineService["Customer Timeline Service (src/lib/crm/timeline.ts)"]
    end

    subgraph Persistence_Layer["Unified PostgreSQL (Supabase)"]
        WACRM_Tables["WACRM Tables (accounts, contacts, messages, conversations)"]
        Typebot_Tables["Typebot Schema (Typebot, Workspace, Result, Log, Answer)"]
        Vector_Storage["pgvector Collections (knowledge_chunks)"]
    end

    Nav --> BuilderMount
    BuilderMount --> TB_Builder
    TB_Builder --> TB_Schemas
    TB_Builder --> AuthBridge
    TB_Engine --> CentralRuntime
    ChannelAdapters --> TB_Engine
    TB_Engine --> HandoffEngine
    TB_Engine --> TimelineService
    AuthBridge --> WACRM_Tables
    TB_Builder --> Typebot_Tables
    TB_Engine --> Typebot_Tables
    CentralRuntime --> Vector_Storage
```

---

## 4. Subsystem Boundaries & Responsibilities

| Subsystem | Primary Responsibilities | Technology Stack |
|---|---|---|
| **WACRM Platform Shell** | Main dashboard, authentication, billing, account management, multi-channel inbox, CRM pipelines, agent builder, and system health diagnostics. | Next.js 16 (App Router), Tailwind CSS, Shadcn UI, `@supabase/ssr`. |
| **Typebot Builder UI** | Visual drag-and-drop workflow authoring, group/block manipulation, edge routing, variable creation, theme customization, and template selection. | React, `@xyflow/react`, Zod, Tailwind CSS, Monaco Editor. |
| **Typebot Execution Engine** | Stepping through blocks, variable evaluation, condition matching, webhook dispatches, session pausing/resuming. | TypeScript, `@typebot.io/bot-engine`, safe JS sandbox. |
| **Central Agent Runtime Bridge** | AI Agent block execution, model routing, pgvector RAG retrieval, anti-SSRF tool calls, financial telemetry. | TypeScript (`src/lib/ai/runtime/engine.ts`), OpenAI, Anthropic, Gemini providers. |
| **Channel Dispatcher Bridge** | Translates Typebot message bubbles and input blocks into native WhatsApp interactive components (buttons, lists, media) and Telegram keyboards. | TypeScript (`src/lib/whatsapp/meta-api.ts`, `src/lib/telegram/`). |
| **Database & Schema Layer** | Stores both WACRM relational data and Typebot workflow definitions, either in a single PostgreSQL instance (via dedicated `typebot` schema) or coordinated databases. | PostgreSQL 15+ (Supabase), Prisma ORM / pg client. |

---

## 5. Summary of Decision Gates

1. **Gate 1 (Legal / Licensing):** Confirmation of commercial licensing authorization or commercial partner agreement from Typebot Licensor.
2. **Gate 2 (Subsystem Architecture):** Final approval of Hybrid Subsystem deployment (Option C).
3. **Gate 3 (Authentication & Tenancy):** Successful token exchange and account isolation validation.
4. **Gate 4 (Execution & Runtime Bridge):** Bi-directional WhatsApp and Telegram execution through Central Agent Runtime.
5. **Gate 5 (Acceptance & Hardening):** Full quality gate pass across Vitest test suite, typecheck, ESLint, and production build.

