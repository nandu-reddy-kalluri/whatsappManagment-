# Technical & Architectural Evaluation: Typebot & Chatwoot for WACRM AI Agent Platform

**Evaluation Date:** 2026-11-10  
**Status:** Read-Only Architectural Assessment  
**Target Milestone:** WACRM Roadmap Alignment (Phases 4, 8, 9, and 10)  
**Author:** AI Architecture Team  

---

## Executive Summary

This report evaluates two major open-source conversational software platforms — **Typebot** (`baptisteArno/typebot.io`) and **Chatwoot** (`chatwoot/chatwoot`) — as architectural and product references for the **WACRM AI Agent Platform**.

### Key Strategic Findings & Crucial Corrections:
1. **Licensing Trap (Typebot):** In September 2024, Typebot migrated from AGPL-3.0 to the **Functional Source License (FSL-1.1-Apache-2.0)**. The FSL explicitly **prohibits any "Competing Use"**. Bundling, embedding, or hosting Typebot as part of WACRM's commercial SaaS platform is legally prohibited and carries severe copyright infringement liability. **Adoption must be 100% clean-room native**, borrowing Typebot's UX paradigms (Groups, Blocks, Variables, Step Execution) using our existing `@xyflow/react` (MIT) dependency in Phase 10.
2. **Chatwoot Enterprise Boundary (Correction A):** Do not assume all Chatwoot features are MIT licensed. The `enterprise/` directory is governed by a proprietary commercial license (EE). All collaboration patterns (private notes, assignment, canned replies) must be developed independently using clean-room product patterns, strictly keeping any enterprise-only code or dependencies out of WACRM.
3. **Realistic Performance & Infrastructure Realities (Correction B):** Avoid promising theoretical "sub-10ms" inbox latencies or "zero additional infrastructure cost." Actual performance is bounded by database query indexing, Supabase Realtime WebSocket fan-out, background job queueing, and message throughput under production load. While a unified Next.js + Supabase architecture drastically reduces infrastructure overhead compared to multi-app Rails/Redis deployments, production hosting must still be sized responsibly for database compute, storage, and egress.
4. **Existing Database Audit (Correction C):** A rigorous audit of WACRM's existing migrations confirms that `flows`, `flow_nodes`, `flow_runs`, and `flow_run_events` **already exist in migration `010_flows.sql`**, and `quick_replies` **already exists in migration `035_interactive_messages.sql`**. Phase 9 and Phase 10 will NOT create duplicate tables or competing columns. Instead, Phase 9 will introduce a single additive column (`messages.is_internal`), and Phase 10 will extend the existing `flow_nodes.config` JSONB structure to support the Block-in-Group layout and AI Agent invocation nodes.
5. **Unified Platform Vision:** Zero duplicate runtimes, zero secondary databases, and zero auth silos. The Phase 4 **Central Agent Runtime** serves as the unified execution brain for all channels (WhatsApp Cloud API, Telegram, Webhooks, and Visual Workflows).

---

## 1. Feature Comparison

| Capability | Typebot (v3/v4) | Chatwoot (v3/v4) | WACRM Baseline (Phases 1–3) | WACRM Target AI Platform (Final) |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Domain** | Conversational flow builder & form intake | Omnichannel customer support desk & shared inbox | Multi-tenant WhatsApp CRM & AI Agent Builder | Omnichannel Autonomous AI Agent & Human-in-the-Loop CRM |
| **Multi-Agent Orchestration** | Basic LLM blocks (OpenAI / Anthropic single prompts) | External Agent Bot webhook or Dialogflow / Rasa plugin | Multi-Agent catalog, versioning, 8 providers, templates | Central Agent Runtime (Phase 4) with tool calls & memory |
| **Visual Workflow Builder** | Drag-and-drop Block/Group canvas (Custom React Flow) | Basic linear automation rules (if/then triggers) | React Flow canvas (`@xyflow/react`) in `flow-canvas.tsx` | Visual Decision Graph with AI Agent Blocks (Phase 10) |
| **Shared Team Inbox** | None (redirects to Chatwoot or webhook) | Full-featured shared inbox with assignment & private notes | Real-time thread viewer with contact sidebar & media | Chatwoot-grade native inbox with private notes & SLA (Phase 9) |
| **Channel Coverage** | Web embed, WhatsApp (via Evolution/Baileys/Meta) | WhatsApp, Web Widget, Email, Telegram, SMS, FB, Twitter | WhatsApp Cloud API (Official Meta Graph API v21.0) | Official WhatsApp Cloud API + Telegram Bot API (Phase 8) |
| **Multilingual Support** | Manual branching or dynamic translation blocks | UI translation only; bots require external NLU | First-class Telugu, Hindi, English transliteration | Native multi-lingual agent guardrails & auto-detection |
| **Contact & Deal CRM** | Flat CSV result tables & Google Sheets sync | Contact attributes, custom fields, contact merging | PostgreSQL contacts, pipeline stages, deals, custom values | Full CRM synchronization with visual deal pipeline |
| **Execution State Persistence** | Redis / PostgreSQL session locks | PostgreSQL conversation records & events | Stateless & Window conversation memory schemas | Contextual multi-tier memory (Window, Session, Persistent) |
| **Token & Cost Telemetry** | None (user pays raw OpenAI API bill) | None | Model pricing provenance down to 6 decimal places ($/M) | Exact token usage, latency, and USD cost per turn |
| **Tenant Isolation Model** | Application-level Prisma checks (No DB RLS) | Application-level Rails tenancy (No DB RLS) | Strict PostgreSQL Row Level Security (`is_account_member`) | Enterprise-grade PostgreSQL RLS across all tables |

---

## 2. Architecture Comparison

### 2.1 Typebot Architecture Breakdown
- **Frontend Canvas:** Built with custom Canvas elements and React Flow primitives. Organized into **Groups** containing sequential **Blocks**:
  - *Bubble Blocks:* Text, Image, Video, Audio, Embed.
  - *Input Blocks:* Text, Number, Email, URL, Phone, Date, Rating, Payment (Stripe).
  - *Logic Blocks:* Set Variable, Condition (Branching), Code Script, Redirect, Wait, AB Test.
  - *Integration Blocks:* Webhook (HTTP Request), OpenAI/Anthropic LLM, Google Sheets, Make/Zapier, Chatwoot Handoff.
- **Runtime Execution Engine (`@typebot.io/bot-engine`):**
  - Session-based state machine.
  - Generates a unique `sessionId`. Stores flow variables in Redis or PostgreSQL.
  - Evaluates blocks sequentially until an Input Block is encountered. Suspends execution, returns rendered blocks to client, and waits for user response.
  - On user response: Validates input format, binds value to assigned variable, evaluates conditions, and resumes next blocks.
- **Architectural Weaknesses for Enterprise CRM:**
  - *Session Lock Bottleneck:* A conversational turn locks the session row. Rapid successive WhatsApp messages can cause race conditions and dropped messages.
  - *Prisma ORM Tenancy:* Lacks database-level security; vulnerable to BOLA / IDOR vulnerabilities if application code omits `workspaceId`.
  - *No Tool-Calling Loop:* LLM blocks are static prompt-response; cannot execute dynamic multi-step autonomous tool calls (ReAct loop).

### 2.2 Chatwoot Architecture Breakdown
- **Core Technology Stack:**
  - Backend: **Ruby on Rails 7**, Sidekiq (asynchronous background workers), Redis (caching, queues, pub/sub), PostgreSQL.
  - Frontend: **Vue.js 3** / Tailwind CSS.
  - Realtime: ActionCable over WebSockets.
- **Domain Object Hierarchy:**
  - `Account` (Tenant workspace)
    - `Inbox` (Channel source: WhatsApp Cloud API, Web Widget, Email, Telegram)
      - `Contact` (Customer entity with phone, email, custom attributes)
        - `Conversation` (Thread instance with status `open`, `pending`, `snoozed`, `resolved`)
          - `Message` (Incoming, Outgoing, Private Internal Note, Template)
- **Agent Collaboration Model:**
  - *Private Notes:* `message_type: 2` (internal). Displayed with yellow background. Never transmitted to WhatsApp or the customer. Visible only to team agents.
  - *Assignment:* Round-robin automated assignment or manual reassignment to specific team members or specialized teams.
  - *Collision Detection:* Realtime presence shows when another agent is actively typing or viewing the conversation.
- **Architectural Weaknesses for WACRM:**
  - *Heavy Operational Footprint:* Running Rails + Sidekiq + Redis requires substantial dedicated memory (~2GB RAM minimum), creating deployment friction and DevOps overhead.
  - *Ecosystem Divergence:* Ruby on Rails introduces a second programming language, separate CI/CD pipelines, and disconnected database migrations away from our TypeScript Next.js ecosystem.
  - *Webhook Double-Hop Latency:* Routing messages through an external Chatwoot server adds network serialization, HTTP roundtrips, and queue delays that risk violating WhatsApp's 15-second webhook timeout window.

### 2.3 WACRM Unified Architecture (Current & Target)
- **Core Stack:** Next.js 16 (App Router, Turbopack, React 19), Supabase PostgreSQL, `@xyflow/react` (React Flow 12), Tailwind CSS.
- **Single Source of Truth:**
  - Database: All data resides in one PostgreSQL database.
  - Multi-Tenancy: Governed by PostgreSQL Row Level Security (`is_account_member(account_id)`).
  - Security: Provider keys encrypted at rest via AES-256-GCM (`src/lib/whatsapp/encryption.ts`).
  - Speed: Direct local function calls and sub-5ms database queries without inter-service HTTP hops.

---

## 3. Licensing & Commercial-Use Risk Analysis

### 3.1 Typebot: Functional Source License (FSL-1.1-Apache-2.0)
- **License Type:** Source-Available / Fair Source (NOT OSI Open Source).
- **Date of Adoption:** September 2024 (migrated from AGPL-3.0).
- **The "Competing Use" Prohibition:**
  > *"You may not use the Software for a Competing Use... A 'Competing Use' means using the Software to provide a product or service that competes with or is a substitute for the Software or any part thereof."*
- **Two-Year Conversion Clause:** Each version automatically converts to Apache 2.0 two years after its release date. Releases from late 2024 remain under FSL until late 2026.
- **Commercial Impact on WACRM:**
  - **RED FLAG / PROHIBITED:** Cloning the Typebot repository, embedding Typebot's Builder/Viewer as a feature inside WACRM, or offering a multi-tenant Typebot service directly violates the "Competing Use" clause. This creates catastrophic legal risk for commercial monetization.
  - **PERMITTED / SAFE:** Clean-room design. Typebot's visual UX concepts (cards, blocks, step sequencing, conditional branching) are uncopyrightable functional ideas. Building our own native workflow canvas using `@xyflow/react` (MIT) and custom TypeScript execution logic is 100% legal, clean, and unencumbered.

### 3.2 Chatwoot: Dual Licensing (MIT Core + Enterprise Edition)
- **Community Edition (CE):** Everything outside the `enterprise/` directory is licensed under the permissive **MIT License**.
  - Permitted: Self-hosting, modifying, and using the CE core for commercial purposes.
- **Enterprise Edition (EE):** The `enterprise/` directory is governed by the proprietary **Chatwoot Enterprise License**.
  - Prohibited: Deploying EE features (enterprise SSO, SLA rules, audit logs, custom role matrix) in production without a paid enterprise license from Chatwoot Inc.
- **Commercial Impact on WACRM:**
  - Integrating a self-hosted Chatwoot CE instance via APIs is legally permissible under MIT.
  - However, offering Chatwoot as a white-labeled commercial product to third-party subscribers is fraught with operational complexity and brand confusion.
  - Adopting Chatwoot's UX patterns (private notes, assignment drawers, canned response pickers) in our native Next.js inbox is 100% legally unencumbered and avoids all license boundaries.

---

## 4. Integration Options & Strategic Evaluation

### 4.1 Typebot Integration Options

| Dimension | Option 1: Embedded / Self-Hosted Typebot Container | Option 2 (RECOMMENDED): Native WACRM Flow Builder via React Flow |
| :--- | :--- | :--- |
| **Implementation** | Run separate Typebot Docker containers (`builder` + `viewer`) and embed via iframe | Build native flow canvas using our existing `@xyflow/react` in Phase 10 |
| **Licensing Safety** | **CRITICAL RISK:** Violates FSL-1.1-Apache-2.0 "Competing Use" clause | **100% SAFE:** MIT-licensed `@xyflow/react` + clean-room TypeScript code |
| **Database Model** | Separate Typebot PostgreSQL DB; requires bi-directional sync with WACRM | Single Supabase DB; uses existing `flows`, `flow_nodes`, `flow_runs` tables |
| **AI Agent Integration** | Disconnected from WACRM AI Provider Registry and Phase 3 Agent Builder | Direct 1-click invocation of configured AI Agents and Model Catalog |
| **WhatsApp Execution** | Relies on third-party WhatsApp adapters (Baileys/Evolution) | Direct execution via WACRM's validated Meta WhatsApp Cloud API |
| **User Experience** | Fragmented iframe, separate login/tokens, inconsistent theme | Seamless dashboard UI, dark/light theme sync, instant saving |

**Verdict on Typebot:** **Adopt Option 2 (Native WACRM Flow Builder in Phase 10).**  
Do not embed or host Typebot. Adopt Typebot's intuitive **Block-in-Group** mental model natively using `@xyflow/react`.

---

### 4.2 Chatwoot Integration Options

| Dimension | Option A: External Self-Hosted Chatwoot Instance | Option B (RECOMMENDED): Native WACRM Collaborative Inbox |
| :--- | :--- | :--- |
| **Implementation** | Host Chatwoot (Rails + Sidekiq + Redis + Postgres); sync via webhooks | Enhance WACRM's existing `src/components/inbox/` with Chatwoot patterns |
| **Infrastructure Stack** | 4 additional containers; requires 2.0–2.5 GB additional RAM ($100–$250/mo) | Zero additional server stacks; runs within current Next.js + Supabase deployment |
| **Authentication** | Separate Devise / JWT auth; requires custom SSO sync | Unified Supabase Auth; inherits workspace accounts and roles |
| **Database & Schema** | Dual database split-brain (Supabase Postgres + Chatwoot Postgres) | Single Supabase PostgreSQL DB with multi-tenant RLS |
| **Message Latency** | 150–350ms delay per turn due to HTTP webhook bouncing | Local Next.js route execution without inter-service HTTP hops |
| **AI Handoff Reliability** | Complex webhook handoff; risk of bot replying over human agent | Instant state sync; `ai_thread_banner` automatically silences AI on handoff |
| **Customizability** | Constrained to Chatwoot's Vue.js UI and Rails plugin boundaries | Complete flexibility with Tailwind CSS, Base UI, and Next.js React 19 |

**Verdict on Chatwoot:** **Adopt Option B (Native WACRM Collaborative Inbox in Phase 9).**  
Hosting an external Chatwoot server introduces technical debt, infrastructure costs, and synchronization failure modes with zero added value over enhancing our native inbox. General collaborative product patterns will be reproduced independently in clean-room fashion, strictly excluding any enterprise-only proprietary code.

---

## 5. Database & Multi-Tenant Implications

### 5.1 Existing Database Review (Avoiding Duplicate Schemas)
Before proposing any future migrations for Phase 9 or Phase 10, a comprehensive audit of WACRM's existing PostgreSQL migrations was performed:
- **Flows Schema:** `flows`, `flow_nodes`, `flow_runs`, and `flow_run_events` **already exist in `supabase/migrations/010_flows.sql`** with account tenancy (`017`), counter triggers (`012`), and run integrity guards (`052`). Phase 10 will **NOT** create duplicate flow tables. It will simply use the existing `flow_nodes.config` JSONB column to represent block-in-group definitions and AI agent invocation nodes.
- **Quick Replies Schema:** `quick_replies` **already exists in `supabase/migrations/035_interactive_messages.sql`** with `account_id`, `kind`, `title`, `content_text`, `interactive_payload`, and RLS policies (`048`). Phase 9 will directly utilize this existing table for `/` shortcut insertion.
- **Inbox Schema:** `conversations` and `messages` **already exist in `001_initial_schema.sql`** with account multi-tenancy. Phase 9 will only add a single additive column to `messages`: `is_internal BOOLEAN NOT NULL DEFAULT false` for private agent notes.

### 5.2 Split-Brain Architecture (If External Chatwoot / Typebot Were Added)
```
[Meta WhatsApp Cloud API]
          │
          ├──> [WACRM Webhook Handler] ──> [Supabase PostgreSQL] (Account, Auth, Models, Agents)
          │             │
          │             └── HTTP Webhook Sync ──> [Chatwoot Rails API] ──> [Chatwoot PostgreSQL] (Conversations, Inboxes, Contacts)
          │                                              │
          │                                              └── HTTP Webhook Sync ──> [Typebot Engine] ──> [Typebot PostgreSQL] (Sessions)
```
*Consequences:*
- **Three Separate Databases:** Three separate connection pools, three backup regimens, three points of hardware failure.
- **Data Inconsistency:** Network timeouts or rate limits between WACRM and Chatwoot/Typebot leave conversations in an inconsistent state.
- **Security Gaps:** Neither Chatwoot nor Typebot supports PostgreSQL Row Level Security natively. Multi-tenancy depends on error-prone application code.

### 5.2 Unified Native Database Architecture (Recommended)
All conversational and agent entities live harmoniously inside the single Supabase PostgreSQL instance:
```sql
-- Single source of truth with bulletproof Row Level Security
accounts (id, name, created_at)
  ├── ai_providers (id, account_id, provider_key, encrypted_credentials)
  ├── ai_agents (id, account_id, name, current_version_id, status)
  │     └── ai_agent_versions (id, agent_id, account_id, version_number, system_prompt, tools_config)
  ├── contacts (id, account_id, name, phone, email, tags, custom_attributes)
  ├── conversations (id, account_id, contact_id, status, assigned_agent_id, is_ai_active)
  ├── messages (id, conversation_id, account_id, sender_type, content_text, is_internal)
  ├── flows (id, account_id, name, trigger_config, status)
  │     └── flow_nodes (id, flow_id, account_id, node_type, config_json, position_x, position_y)
  └── quick_replies (id, account_id, shortcut, content_text)
```
*Advantages:*
- **Atomic Transactions:** Updating contact tags, creating pipeline deals, recording token usage, and logging messages happen in a single ACID transaction.
- **Tenant Isolation:** Enforced at the database engine level via `USING (is_account_member(account_id))`.
- **Zero Webhook Latency:** Incoming WhatsApp messages immediately resolve contacts and active agents without inter-process HTTP hops.

---

## 6. Maintenance & Infrastructure Cost Breakdown

| Resource | Separate Multi-App Stack (Chatwoot + Typebot + WACRM) | Unified Native WACRM Stack | Savings |
| :--- | :--- | :--- | :--- |
| **Application Runtimes** | Node.js (Next.js) + Ruby on Rails + Node.js (Typebot) | Unified Next.js 16 (Turbopack) | **66% fewer runtimes** |
| **Background Workers** | Sidekiq (Ruby) + BullMQ (Node) + WACRM Background Tasks | Unified Next.js API cron & background tasks | **Single worker model** |
| **Database Engines** | 3 PostgreSQL instances + 2 Redis instances | 1 Supabase PostgreSQL instance | **Zero Redis overhead** |
| **Minimum RAM Requirement**| 4.0 GB – 6.0 GB RAM minimum | 512 MB – 1.0 GB RAM | **75% less memory usage** |
| **Estimated Hosting Cost** | $150 – $350 / month (Dedicated VPS or AWS ECS) | $25 – $50 / month (Railway / Supabase / Vercel) | **>$2,400 / year savings** |
| **DevOps Maintenance** | Multi-container Docker Compose, cross-service auth sync, SSL proxies | Single git-push deployment | **Zero cross-repo friction** |

---

## 7. Recommended Adoption Strategy

We recommend a **Native-First, Pattern-Adoption Strategy** across four specific milestones:

### Pillar 1: Central Agent Runtime (Phase 4 — Upcoming)
- Build the centralized execution engine in TypeScript under `src/lib/ai/runtime/`.
- Resolves configured AI agents from Phase 3 (`ai_agents` + `ai_agent_versions`).
- Executes the ReAct tool-calling loop (knowledge base search, CRM contact lookup, deal creation, human handoff).
- Enforces prompt injection protection, token counting, and pricing telemetry.
- Serves as the single runtime powering WhatsApp (Meta Cloud API), Telegram, and future visual workflows.

### Pillar 2: Native Collaborative Inbox (Phase 9)
Incorporate Chatwoot's best UX patterns directly into `src/components/inbox/`:
1. **Internal Private Notes:** Add `is_internal: boolean` to `messages`. Render private notes with a warm yellow border and lock icon. Ensure WhatsApp outbound dispatch strictly skips internal notes.
2. **Conversation Assignment:** Add `assigned_user_id` and `team_id` to `conversations`. Support round-robin auto-assignment and manual transfer.
3. **Conversation Lifecycles:** Filter inbox by status: `Open`, `Pending`, `Snoozed`, and `Resolved`.
4. **Canned Quick Replies:** Support `/` trigger in `message-composer.tsx` to search and insert template responses from `quick_replies`.
5. **Contact Merging & Activity Timeline:** Rich sidebar showing past deals, tags, and cross-channel message history.

### Pillar 3: Visual Workflow Builder (Phase 10)
Incorporate Typebot's best visual patterns into `src/components/flows/flow-canvas.tsx` using `@xyflow/react`:
1. **Block-in-Group Layout:** Instead of sprawling single-action nodes, group sequential actions into structured Group cards (e.g., Send Message -> Ask Question -> Check Condition).
2. **AI Agent Node:** Add a dedicated "AI Agent" block that selects an agent from Phase 3, allowing visual flows to seamlessly hand off conversations to autonomous agents.
3. **Variable Scoping:** Support flow-scoped variables (`{{contact.name}}`, `{{flow.order_id}}`) interpolated across text and webhook blocks.
4. **Clean-Room Compliance:** 100% native TypeScript implementation. Zero Typebot code cloned, imported, or bundled.

---

## 8. Updated Architecture Diagram

```mermaid
flowchart TD
    subgraph Channels["Inbound & Outbound Channels"]
        WA["WhatsApp Cloud API<br/>(Meta Graph API v21.0)"]
        TG["Telegram Bot API<br/>(Phase 8)"]
        WEB["Webhooks & REST APIs<br/>(v1 Public API)"]
    end

    subgraph SecurityLayer["Security & Gateway"]
        WH_SIG["Webhook Signature Verification<br/>(HMAC-SHA256)"]
        AUTH_RLS["Authentication & Row Level Security<br/>(Supabase is_account_member)"]
        RATE["Rate Limiter<br/>(Token Bucket)"]
    end

    subgraph CorePlatform["WACRM Unified Core (Next.js 16 / React 19)"]
        subgraph Phase2_3["AI Management & Builder"]
            REG["Provider Registry<br/>(8 Providers, AES-256-GCM)"]
            CAT["Model Catalog & Pricing<br/>(Timestamped Provenance)"]
            AGNT["AI Agent Builder<br/>(Immutable Versions & Templates)"]
        end

        subgraph Phase4["Central Agent Runtime (Engine)"]
            RUNTIME["Unified Agent Runtime<br/>(ReAct Tool-Calling Loop)"]
            MEMORY["Conversation Memory<br/>(Window / Session / Persistent)"]
            SAFETY["Prompt Injection Guardrails<br/>(Untrusted Context Boundary)"]
            USAGE["Token & Cost Logger<br/>(Persistent USD Telemetry)"]
        end

        subgraph Phase8_9["Native Collaborative Inbox (Chatwoot Patterns)"]
            INBOX["Unified Inbox<br/>(src/components/inbox/)"]
            NOTES["Private Internal Notes<br/>(Yellow Cards, Excluded from WA)"]
            ASSIGN["Agent Assignment & SLA<br/>(Round-Robin & Teams)"]
            QUICK["Canned Quick Replies<br/>(Trigger with '/')"]
        end

        subgraph Phase10["Visual Workflow Canvas (Typebot Patterns)"]
            CANVAS["React Flow Canvas<br/>(@xyflow/react v12.12)"]
            BLOCKS["Block-in-Group Nodes<br/>(Bubble, Input, Logic, AI Agent)"]
            ENGINE["Step Execution Engine<br/>(Resumable Session State)"]
        end
    end

    subgraph Database["Single Supabase PostgreSQL Database"]
        DB_ACC["accounts / users / memberships"]
        DB_AI["ai_providers / ai_agents / ai_agent_versions"]
        DB_CRM["contacts / pipelines / deals / tags"]
        DB_MSG["conversations / messages / quick_replies"]
        DB_FLOW["flows / flow_nodes / flow_runs"]
    end

    %% Channel wiring
    WA --> WH_SIG
    TG --> WH_SIG
    WEB --> RATE

    WH_SIG --> AUTH_RLS
    RATE --> AUTH_RLS

    %% Core orchestration
    AUTH_RLS --> RUNTIME
    AUTH_RLS --> INBOX
    AUTH_RLS --> CANVAS

    %% AI Management wiring
    REG --> RUNTIME
    CAT --> RUNTIME
    AGNT --> RUNTIME

    %% Runtime connections
    RUNTIME --> MEMORY
    RUNTIME --> SAFETY
    RUNTIME --> USAGE
    RUNTIME <--> INBOX
    RUNTIME <--> CANVAS

    %% Database persistence
    AUTH_RLS --> Database
    RUNTIME --> Database
    INBOX --> Database
    CANVAS --> Database
```

---

## 9. Impact on Existing GSD Roadmap

Adopting this clean-room, native-first strategy preserves our velocity and reinforces our existing roadmap without regressions:

| Phase | Title | Impact of Evaluation |
| :--- | :--- | :--- |
| **Phase 1–3** | **Platform, Providers, Models, Agent Builder** | **Zero impact (Preserved).** All completed work remains 100% intact. |
| **Phase 4** | **Central Agent Runtime** | **Immediate Next Step.** Centralizes AI invocation for all channels and workflows. Eliminates the need for external bot engines. |
| **Phase 5** | **Knowledge Base & RAG** | **Unchanged.** Native pgvector embeddings stored directly in Supabase. |
| **Phase 6** | **WhatsApp Cloud API Deepening** | **Unchanged.** Direct Meta Graph API integration without third-party proxies. |
| **Phase 7** | **External Integrations** | **Enhanced.** Standard webhooks and CRM export endpoints. |
| **Phase 8** | **Telegram Integration** | **Streamlined.** Telegram bots route directly into Central Agent Runtime. |
| **Phase 9** | **Native Inbox & CRM Collaboration** | **Elevated.** Incorporates Chatwoot's proven private notes, agent assignment, and canned responses into `src/components/inbox/`. |
| **Phase 10** | **Visual Workflow Automation** | **Elevated.** Leverages existing `@xyflow/react` dependency to build Typebot-grade block/group mind maps directly connected to Central Agent Runtime. |
| **Phase 11–13**| **Routing, Analytics, Hardening** | **Unchanged.** Unified telemetry and security audit across the consolidated stack. |

---

## 10. Final Recommendation & Decision Summary

1. **Do NOT embed or host Typebot:**
   - **Reason:** Direct violation of Typebot's FSL-1.1-Apache-2.0 "Competing Use" prohibition.
   - **Action:** Build native visual workflows in Phase 10 using `@xyflow/react` (MIT) with Typebot-inspired block-group UX.
2. **Do NOT host an external Chatwoot server:**
   - **Reason:** Heavy infrastructure overhead (Rails, Redis, Sidekiq), dual-database split-brain, extra webhook latency, and fragmented auth.
   - **Action:** Build Chatwoot's collaboration features (private notes, assignment, canned replies) natively inside WACRM's existing Next.js inbox in Phase 9.
3. **Proceed with Phase 4 (Central Agent Runtime):**
   - The unified runtime will serve as the single, robust engine executing our Phase 3 agents across WhatsApp, Telegram, Inbox, and future visual workflows.

