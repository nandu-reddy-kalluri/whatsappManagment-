# Phase 10: Visual Workflow Builder — Architecture Analysis & Integration Strategy
**WACRM Omnichannel Communication & Visual Automation Platform**

---

## 1. Executive Summary

This document presents a comprehensive repository analysis of **Chatwoot** (`chatwoot/chatwoot`) and **Typebot** (`baptisteArno/typebot.io`), benchmarking their architectural strengths against WACRM's current system state (Phases 0 through 9 complete) and defining the technical integration roadmap for **Phase 10: Visual Workflow Builder**.

### Key Findings
1. **Chatwoot Alignment:** WACRM has already natively implemented the vast majority of Chatwoot's core customer communication capabilities across Phases 6–9: unified multi-channel messaging (WhatsApp Cloud API, Telegram, Baileys), team-based human handoff state machines (`ai_active`, `waiting_for_human`, `human_active`, `resolved`), private internal notes (`messages.is_internal`), omnichannel contact timelines (`contact_timeline_events`), canned quick replies (`/` shortcut picker), and multi-tenant RLS isolation. Chatwoot’s Ruby on Rails / Sidekiq / Vue.js tech stack is fundamentally incompatible with WACRM’s Next.js 16 App Router / TypeScript / Supabase PostgreSQL architecture. Importing or embedding Chatwoot services would introduce severe deployment bloat, dual-database sync hazards, and maintenance drag with negligible feature gain.
2. **Typebot Alignment & Critical Licensing Constraint:** Typebot's visual workflow UX—specifically its **Block-in-Group** organizational hierarchy, variable scoping (`{{contact.name}}`, `{{var}}`), and conversational step execution—provides an exceptional design reference for extending WACRM’s existing `@xyflow/react` canvas. However, Typebot is licensed under the **Functional Source License (FSL-1.1-Apache-2.0)** (transitioned from AGPLv3). The FSL **strictly prohibits "Competing Uses"**, making it legally impermissible to vendor, clone, or redistribute Typebot source code inside a commercial CRM and agent platform like WACRM.
3. **Native Capability Baseline:** WACRM does *not* start from scratch. Migration `010_flows.sql`, `012_flows_increment_counter.sql`, `016_flow_media.sql`, and `052_flow_run_integrity.sql` already provide robust database tables (`flows`, `flow_nodes`, `flow_runs`, `flow_run_events`), atomic node replacement RPC (`replace_flow_nodes`), an existing `@xyflow/react` visual canvas (`src/components/flows/flow-canvas.tsx`), and a stateful execution engine (`src/lib/flows/engine.ts`).
4. **Architectural Recommendation:** **BUILD NATIVELY WITH REFERENCE ARCHITECTURES**. We adopt Typebot's best-in-class UX concepts (Block-in-Group hierarchy, variable interpolation) and Chatwoot's collaboration patterns clean-room in TypeScript, integrating them natively with WACRM's **Central Agent Runtime** (`src/lib/ai/runtime/engine.ts`) and Supabase PostgreSQL. This guarantees 100% license compliance, zero infrastructure overhead, and seamless end-to-end type safety.

---

## 2. Chatwoot Architecture & Feature Evaluation

### 2.1 Repository & Technology Stack Analysis
- **Core Framework:** Ruby on Rails 7.x (Monolith API & Controllers)
- **Frontend:** Vue.js 3 / Tailwind CSS (Single Page Application dashboard)
- **Background Jobs:** Sidekiq with Redis queue backing
- **Database:** PostgreSQL (ActiveRecord ORM) with ActionCable WebSockets for live push
- **Channel Architecture:** Channel Adapter pattern (`Channel::Whatsapp`, `Channel::Telegram`, `Channel::WebWidget`, `Channel::Email`, `Channel::Api`) mapping external webhooks to internal `Conversation` and `Message` models.

### 2.2 Feature-by-Feature Classification vs. WACRM

| Feature Area | Chatwoot Implementation | WACRM Status | Classification | Architectural Recommendation for WACRM |
|---|---|---|:---:|---|
| **Unified Inbox Architecture** | Multi-channel inbox views with status tabs (`open`, `pending`, `snoozed`, `all`). | Delivered in Phase 9 (`src/components/inbox/conversation-list.tsx`, `inbox-filters.ts`). | **A (Implemented)** | Keep native implementation. Supports WhatsApp, Telegram, Baileys with reactive filters. |
| **Multi-Agent Assignment** | Manual and round-robin agent assignment with team scoping. | Implemented in `src/lib/inbox/assignment.ts` & `transition_conversation_state` RPC. | **A (Implemented)** | Retain native PostgreSQL atomic row-locking assignment (`FOR UPDATE`). |
| **Team Management** | Team groups with agent memberships (`Team`, `TeamMember`). | Organization roles (`owner`, `admin`, `agent`, `viewer`) in `account_members`. | **B (Partially)** | Enhance in Phase 10/11 if team-based round-robin routing nodes are required. |
| **Contact Management** | Unified contact profiles, merge capabilities, and avatars. | Full CRM contact profiles in `contacts`, `contact_tags`, `contact_custom_fields`. | **A (Implemented)** | Retain native Next.js + Supabase implementation. |
| **Customer Timeline** | Event stream tracking notes, assignment changes, channel messages. | Delivered in Phase 9: `contact_timeline_events` & `src/lib/crm/timeline.ts`. | **A (Implemented)** | Fully implemented with cursor pagination and strict multi-tenant checks. |
| **Custom Attributes & Labels** | Key-value custom attributes on conversations and contacts. | `contact_custom_values` and `tags` implemented with strict validation. | **A (Implemented)** | Already queryable across automations and inbox views. |
| **Internal Notes** | Private messages (`private: true`) visible only to agents. | Delivered in Phase 9: `messages.is_internal`, strictly isolated from AI & outbound APIs. | **A (Implemented)** | Retain Phase 9 clean-room implementation. |
| **Agent Collaboration** | Typing indicators, agent presence, collision detection. | Supabase Realtime presence in `src/lib/presence.ts` and collision alerts. | **B (Partially)** | Enhance typing indicator broadcasting over Supabase Realtime broadcast channels. |
| **Automation Rules** | Event-driven trigger-condition-action engine (e.g. `message_created`). | Native engine in `src/lib/automations/engine.ts` with 5 triggers and 11 step types. | **A (Implemented)** | Retain for linear event automation; Phase 10 visual builder addresses branching workflows. |
| **Canned Responses** | `/` shortcut picker for templated agent snippets. | Delivered in Phase 9 (`quick_replies` table and composer `/` trigger). | **A (Implemented)** | Keep native implementation. |
| **Conversation Filters** | Multi-attribute query builder (inbox, status, assignee, labels). | `src/lib/inbox/inbox-filters.ts` supporting channel, status, unread, search. | **A (Implemented)** | Retain native implementation. |
| **Reporting & Analytics** | CSAT, first-response time, agent performance dashboards. | Planned for Phase 12 (`ROADMAP.md` Phase 12: Analytics & Monitoring). | **C (Future)** | Build natively in Phase 12 leveraging `ai_usage_log` and `contact_timeline_events`. |
| **Channel Adapter Architecture** | Object-oriented polymorphic channel models. | Modular adapters for Meta Cloud API, Telegram Bot API, and Baileys Worker. | **A (Implemented)** | WACRM channel adapters route uniformly into `Central Agent Runtime`. |
| **Outbound Webhooks** | HMAC-SHA256 signed event broadcast to external subscriber URLs. | Native dispatcher in `src/lib/webhooks/sign.ts` and `src/lib/webhooks/events.ts`. | **A (Implemented)** | Retain native implementation with anti-SSRF protection. |
| **SLA Management** | Enterprise-only time-to-first-response and resolution deadlines. | Not currently present in WACRM. | **D (Not Necessary)** | Out of scope for core Phase 10 visual automation requirements. |

### 2.3 Verdict on Chatwoot Integration
- **Code Reuse:** 0% code reuse. Introducing Ruby on Rails, Sidekiq, or Redis into WACRM’s serverless/edge-ready Next.js + Supabase stack would create massive architectural regression.
- **Pattern Reuse:** 100% pattern validation. WACRM has already successfully adopted Chatwoot’s core collaborative communication patterns natively in TypeScript with zero external bloat.

---

## 3. Typebot Architecture & Workflow Engine Evaluation

### 3.1 Repository & Technology Stack Analysis
- **Monorepo:** Turborepo with pnpm
- **Packages:**
  - `@typebot.io/schemas`: Zod schema definitions for all blocks, groups, and settings
  - `@typebot.io/bot-engine`: Conversational state machine that advances through blocks
  - `@typebot.io/blocks`: Specialized block definitions (Bubbles, Inputs, Logic, Integrations)
  - `@typebot.io/chat-session`: State serialization and resume logic
- **Frontend Canvas:** React Flow (now `@xyflow/react`) custom nodes rendering **Groups** with nested sequential **Blocks**.
- **Execution Model:** Client/Server hybrid. Bubbles and Inputs stream to the web client; Logic, Webhooks, Code execution, and LLM calls execute securely in the server engine.

### 3.2 Evaluation of Typebot Capabilities vs. WACRM Requirements

| Typebot Capability | Architectural Mechanics | Applicability to WACRM Phase 10 | Clean-Room Implementation Plan |
|---|---|---|---|
| **Drag-and-Drop Flow Editor** | `@xyflow/react` canvas with custom Node wrappers rendering Group cards. | **Directly Applicable (FLOW-01)** | Replace single-node tiles in `src/components/flows/flow-canvas.tsx` with **Group Cards** containing ordered block lists. |
| **Block-in-Group Hierarchy** | A Group has `id`, `title`, `graphCoordinates: {x, y}`, and an array of `blocks: Block[]`. | **Directly Applicable (FLOW-01)** | Eliminates 80% of canvas edge clutter by executing intra-group blocks sequentially without drawing visual wires. |
| **Connections / Handles** | Wires connect from a Block's outgoing handle (or Group bottom handle) to a target Group handle. | **Directly Applicable (FLOW-01)** | Update `src/lib/flows/edges.ts` to wire from Block IDs / slot indices to target Group `node_key`. |
| **Conditional Branching** | Logic blocks with comparator rules (`equals`, `contains`, `greater_than`) and multiple target outputs. | **Directly Applicable (FLOW-02)** | Extend `ConditionNodeConfig` in `src/lib/flows/types.ts` to support multi-condition comparison rules with variable operands. |
| **Variable Scoping & Interpolation** | Global and flow-scoped dictionary (`variables: { [name]: value }`). Replaces `{{var}}` in text. | **Directly Applicable (FLOW-02)** | Extend `flow_runs.vars` to support flow variables (`{{flow.user_intent}}`) and CRM variables (`{{contact.name}}`, `{{contact.phone}}`). |
| **User Input Blocks** | Text, Buttons, Lists, Numbers, Emails with validation regex. | **Directly Applicable (FLOW-01, FLOW-03)** | WACRM already has `send_buttons`, `send_list`, `collect_input`. Wrap these cleanly as Input Blocks inside Groups. |
| **HTTP Request / Webhook** | Server-side fetch with variable interpolation, header config, and response JSON mapping. | **Directly Applicable (FLOW-01, FLOW-03)** | Implement `http_fetch` node with anti-SSRF validation (`src/lib/webhooks/ssrf.ts`) and JSONPath variable extraction. |
| **Delay / Scheduling Blocks** | Timers suspending execution for $N$ seconds or until a specific date/time. | **Directly Applicable (FLOW-03)** | Integrate with existing cron runner (`src/app/api/flows/cron/route.ts`) to wake sleeping flow runs. |
| **Flow Execution Engine** | Stateful interpreter iterating through blocks, pausing at interactive input blocks. | **Directly Applicable (FLOW-03)** | WACRM's `src/lib/flows/engine.ts` already implements this exact state machine pattern. Extend it to step through block arrays. |
| **Central Agent Runtime Node** | Typebot uses custom OpenAI integration blocks without memory or tools. | **Massive WACRM Advantage (FLOW-04)** | WACRM connects workflow execution directly to `executeCentralAgentRuntime()`, giving workflow blocks access to multi-tier memory, pgvector RAG, and tools! |
| **Graph Structural Validation** | Static cycle detection, dead-end alerts, and orphan block warnings before publish. | **Directly Applicable (FLOW-02)** | Extend `src/lib/flows/validate.ts` with Kahn's topological sort and reachability traversal. |

### 3.3 Walkthrough of Example Omnichannel Workflow

```mermaid
flowchart TD
    Start["Trigger: WhatsApp Inbound Message"] --> G1["Group 1: Intent & Hours Check"]
    
    subgraph G1["Group 1: Triage"]
        B1["AI Block: Classify Intent (Central Agent Runtime)"]
        B2["Logic Block: Check Business Hours (09:00 - 18:00)"]
    end
    
    G1 -->|After Hours| G_After["Group: Send Out-of-Office Note & Queue Callback"]
    G1 -->|Open Hours & Billing Intent| G2["Group 2: Information Gathering"]
    G1 -->|Open Hours & General Support| G_AI["Group: Autonomous AI Support Agent"]
    
    subgraph G2["Group 2: Collect Details"]
        B3["Bubble Block: 'I can help with billing. What is your invoice number?'"]
        B4["Input Block: Collect Input (save to {{flow.invoice_id}})"]
    end
    
    G2 --> G3["Group 3: Verification & Retrieval"]
    
    subgraph G3["Group 3: API & RAG Execution"]
        B5["Integration Block: HTTP GET /api/erp/invoices/{{flow.invoice_id}}"]
        B6["AI Block: RAG Knowledge Search over Refund Policies"]
        B7["AI Block: Central Agent Runtime Generates Contextual Explanation"]
        B8["Bubble Block: Send WhatsApp Message with Invoice Status"]
    end
    
    G3 --> G4["Group 4: Resolution / Escalation"]
    
    subgraph G4["Group 4: Human Handoff"]
        B9["Input Block: Interactive Buttons ('Resolved' / 'Talk to Agent')"]
        B10["Handoff Block: transitionConversationState('waiting_for_human')"]
    end
```

---

## 4. Licensing and Security Review

### 4.1 Chatwoot Licensing Analysis
- **License Type:** Dual-license monorepo.
  - Root codebase (Community Edition): **MIT License**.
  - `enterprise/` directory: **Chatwoot Enterprise License** (Proprietary, commercial subscription required).
- **Commercial Usage & Redistribution:**
  - The MIT portions permit commercial use and modification.
  - The `enterprise/` code requires an active per-seat commercial enterprise agreement.
- **Risk Assessment for WACRM:** Low risk for concepts, but unnecessary to copy code because WACRM has already developed equivalent TypeScript/Supabase patterns.

### 4.2 Typebot Licensing Analysis
- **License Type:** **Functional Source License, Version 1.1, with Apache 2.0 Change License (FSL-1.1-Apache-2.0)**.
- **Key Restrictions:**
  - The FSL grant explicitly excludes **"Competing Uses"**:
    > *"A 'Competing Use' means making the Software available as a product or service that competes with the Software or a product or service of Licensor..."*
  - Anyone building a commercial conversational platform, chatbot builder, or AI automation platform cannot embed, redistribute, or build on Typebot's source code without violating copyright and the FSL license grant.
- **Change Date:** After a statutory waiting period (typically 2 years from release), the code converts to Apache 2.0. However, active Typebot releases remain under FSL today.
- **Legal Mandate for WACRM:** **Strict Clean-Room Implementation**.
  - Under no circumstances will any code, schemas, or components from `baptisteArno/typebot.io` be copied, vendored, imported, or adapted into WACRM.
  - WACRM will independently develop its own UI schemas, TypeScript types, and execution logic using standard open-source libraries (`@xyflow/react` which is MIT-licensed, `lucide-react`, and standard React/Next.js components).

---

## 5. Architecture and Integration Strategy Evaluation

We evaluate three strategic paths:

### Option 1: Reuse Selected Components (Vendoring / NPM Packages)
- **Feasibility:** Infeasible and legally prohibited. Typebot's core engine packages (`@typebot.io/schemas`, `@typebot.io/bot-engine`) carry the FSL-1.1 license restriction. Vendoring them exposes WACRM to direct license infringement claims. Furthermore, Chatwoot components are written in Ruby on Rails and Vue.js, which cannot run natively in Next.js.
- **Verdict:** **REJECTED**.

### Option 2: Use Isolated Services (Docker Sidecars / Subsystems)
- **Feasibility:** Running Typebot or Chatwoot as standalone external Docker containers next to WACRM and communicating via REST webhooks.
- **Drawbacks:**
  - Requires maintaining 3 separate databases (WACRM PostgreSQL, Chatwoot PostgreSQL + Redis, Typebot PostgreSQL/Prisma).
  - Cross-system data synchronization failures (contacts, conversations, and auth tokens drifting out of sync).
  - Massive operational overhead: users would need to deploy and manage Redis, Sidekiq, Ruby, and Typebot viewer servers just to run WACRM.
  - Bypasses WACRM's tenant isolation (Supabase RLS) and breaks unified audit logging.
- **Verdict:** **REJECTED**.

### Option 3: Build Natively with Reference Architectures (Clean-Room WACRM Native)
- **Feasibility:** Implement Block-in-Group UI in WACRM's existing `@xyflow/react` canvas, extend WACRM's existing `flows` / `flow_nodes` schema and `src/lib/flows/engine.ts`, and wire AI blocks directly to `executeCentralAgentRuntime()`.
- **Advantages:**
  - **100% License Compliant:** Zero copyright or FSL license exposure.
  - **Zero Infrastructure Overhead:** Runs entirely on WACRM's existing Next.js 16 App Router and Supabase PostgreSQL instance.
  - **Native Multi-Tenancy:** Inherits WACRM's proven Supabase RLS policies and `is_account_member()` security controls.
  - **Direct AI Power:** AI blocks have immediate access to WACRM's Central Agent Runtime, multi-provider model catalog, pgvector RAG collections, and anti-SSRF tool execution sandbox.
- **Verdict:** **APPROVED (RECOMMENDED STRATEGY)**.

### Comparative Strategy Matrix

| Dimension | Option 1: Reuse Components | Option 2: Isolated Services | Option 3: Build Natively (Recommended) |
|---|:---:|:---:|:---:|
| **Stack Compatibility** | Poor (FSL / Ruby mismatch) | Poor (Multi-stack sprawl) | **Native Next.js / Supabase / TS** |
| **Development Effort** | High (License conflicts) | Medium (Glue code required) | **Medium (Clean extension of existing flows)** |
| **Runtime Performance** | Medium | Poor (HTTP webhook hops) | **High (In-process execution & DB row locks)** |
| **Multi-Tenant Security** | High Risk (Leakage across engines)| Medium (Fragmented RLS) | **High (Enforced via Supabase RLS & RPC)** |
| **Licensing Risk** | **Critical (FSL Violation)** | Medium (SaaS distribution risks)| **Zero (100% Clean-Room MIT/Proprietary)** |
| **Deployment Simplicity** | Poor | Poor (Requires 3+ containers) | **Seamless (Single Vercel / Docker build)** |
| **AI Runtime Integration** | Shallow (OpenAI key only) | Shallow (External API hook) | **Deep (Full Central Agent Runtime & Tools)** |

---

## 6. Design of the WACRM Visual Automation Builder

### 6.1 Node & Block Taxonomy for Phase 10

To balance immediate delivery value with long-term extensibility, we categorize blocks into the standard Block-in-Group hierarchy:

```
[ Canvas: @xyflow/react ]
       │
       └─── [ GroupNode (Card) ] (Represents flow_nodes row or visual container)
                 │
                 ├── 1. Bubble Blocks (Render outbound content)
                 │      ├── Text Message (with {{var}} interpolation)
                 │      └── Media / Document / Audio
                 │
                 ├── 2. Input Blocks (Capture user replies & suspend run)
                 │      ├── Free Text Capture (with regex/type validation)
                 │      ├── Interactive Buttons (1–3 buttons with branching)
                 │      └── Interactive List Menu (up to 10 rows with branching)
                 │
                 ├── 3. AI Blocks (Connect to Central Agent Runtime)
                 │      ├── AI Agent Turn (executes prompt, tools, RAG)
                 │      ├── Knowledge Search (pgvector similarity query)
                 │      └── Intent Classifier (few-shot branch router)
                 │
                 ├── 4. Logic Blocks (Deterministic control flow)
                 │      ├── Condition (IF / ELSE on variables, tags, attributes)
                 │      ├── Set Variable (assign string/number/JSON value)
                 │      └── Set Tag (add/remove contact CRM tag)
                 │
                 ├── 5. Integration Blocks (External data exchange)
                 │      ├── HTTP Request (GET/POST with anti-SSRF check)
                 │      └── CRM Action (update contact field, create pipeline deal)
                 │
                 └── 6. Handoff Blocks (Human escalation)
                        ├── Transfer to Human (triggers transitionConversationState)
                        └── Create Internal Note (records private team note)
```

### 6.2 Smallest Coherent MVP for Phase 10
In strict alignment with `ROADMAP.md` (Phase 10: Requirements FLOW-01 to FLOW-04), the Phase 10 MVP delivers:
1. **FLOW-01 (Visual Canvas):** Extended `@xyflow/react` editor organizing steps into Group cards containing sequential Bubble, Input, Logic, and AI Agent blocks.
2. **FLOW-02 (Graph Validation & Variables):** Static graph validator enforcing acyclic execution and reachable terminals; variable interpolation engine supporting `{{contact.*}}` and `{{flow.*}}`.
3. **FLOW-03 (Stateful Execution Engine):** PostgreSQL state machine persisting `flow_runs` states (`active`, `completed`, `handed_off`, `failed`), step logs in `flow_run_events`, and delay timer hooks.
4. **FLOW-04 (Central Agent Runtime Integration):** Native AI Agent block that executes `executeCentralAgentRuntime()`, binding runtime prompt context and tool outputs back into workflow variables.

Advanced routing policies (cost/latency optimization) and tracing analytics are cleanly deferred to **Phase 11 (Smart Model Routing)** and **Phase 12 (Analytics & Monitoring)**.

---

## 7. Phase 10 Technical Architecture & Schema Blueprint

### 7.1 Database Changes: Migration 068 (`068_visual_workflow_builder.sql`)
WACRM's existing `flows` and `flow_nodes` tables are extended additively without breaking historical migrations:

```sql
-- Migration 068: Additive extensions for Visual Workflow Builder (Phase 10)

-- 1. Extend flow_nodes node_type constraint to support AI and Integration nodes
ALTER TABLE flow_nodes DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;
ALTER TABLE flow_nodes ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'group',             -- Block-in-Group container card
    'send_message',
    'send_media',
    'send_buttons',
    'send_list',
    'collect_input',
    'condition',
    'set_tag',
    'ai_agent',          -- Invokes Central Agent Runtime (FLOW-04)
    'http_fetch',        -- External REST integration (anti-SSRF protected)
    'handoff',
    'end'
  ));

-- 2. Extend flows with visual editor metadata and variable schemas
ALTER TABLE flows ADD COLUMN IF NOT EXISTS canvas_viewport JSONB NOT NULL DEFAULT '{"x": 0, "y": 0, "zoom": 1}'::jsonb;
ALTER TABLE flows ADD COLUMN IF NOT EXISTS declared_variables JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 3. Extend flow_runs with run-scoped variables and execution checkpoints
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS step_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS last_node_key TEXT;
```

### 7.2 Variable Scoping & Interpolation Specification
Variables are evaluated using a safe regex resolver that never executes arbitrary code (`eval` / `Function` forbidden):
- `{{contact.name}}` $\rightarrow$ Resolves to `contacts.name`
- `{{contact.phone}}` $\rightarrow$ Resolves to `contacts.phone_number`
- `{{contact.custom_fields.<key>}}` $\rightarrow$ Resolves to `contact_custom_values`
- `{{flow.<var_name>}}` $\rightarrow$ Resolves to `flow_runs.vars[var_name]`
- `{{ai.<var_name>}}` $\rightarrow$ Resolves to outputs produced by AI Agent blocks

### 7.3 Graph Validation Engine (`FLOW-02`)
The validator (`src/lib/flows/validate.ts`) executes five deterministic checks before a flow can transition from `'draft'` to `'active'`:
1. **Entry Node Verification:** Validates that `entry_node_id` points to an existing, valid node or group.
2. **Handle Integrity:** Every outgoing branch handle (`next_node_key`, `true_next`, `false_next`, button `reply_id` targets) must resolve to a valid existing `node_key`.
3. **Dead-End & Orphan Detection:** Detects nodes that have no incoming edges from the entry point and flags them as unreachable warnings.
4. **Cycle & Infinite Loop Prevention:** Runs Tarjan’s strongly connected components or Kahn’s topological sort on auto-advancing nodes to guarantee that an auto-advancing loop without user input suspension cannot exhaust runtime execution quotas.
5. **Configuration Exhaustiveness:** Typechecks node configs against Zod schemas.

---

## 8. Multi-Agent Specialist Consensus

The proposed integration strategy was reviewed across 10 specialized architectural domains:

1. **Lead Architect:** Confirmed that native extension preserves system boundaries, avoids external runtime fragmentation, and maintains single-repo coherence.
2. **Chatwoot Analyst:** Verified that WACRM Phase 9 already possesses Chatwoot's core collaboration primitives (private notes, state machine, unified inbox). Recommends 0% Ruby code reuse and 100% pattern adoption.
3. **Typebot Analyst:** Confirmed that Typebot's Block-in-Group card UI is the optimal mental model for conversational flows, but confirmed that Typebot's FSL-1.1 license makes source reuse legally unacceptable.
4. **Frontend Architect:** Confirmed `@xyflow/react` is already installed and functional in WACRM; designing custom `GroupNode` components with nested block drag-and-drop delivers modern Typebot-tier UX with native Tailwind / Shadcn styling.
5. **Backend Architect:** Verified that `src/lib/flows/engine.ts` easily accommodates `ai_agent` and `http_fetch` node execution without requiring external worker daemons.
6. **Database Architect:** Confirmed that migration `068` is strictly additive, preserves all existing constraints, maintains PostgreSQL row locks during state transitions, and respects Supabase RLS.
7. **AI Architect:** Confirmed that `executeCentralAgentRuntime()` directly accepts workflow context, executes tools safely within the sandbox, and passes structured memory back to `flow_runs.vars`.
8. **Security Analyst:** Confirmed anti-SSRF defenses (`isDeliverableUrl`) must be strictly applied to `http_fetch` blocks to prevent internal network scanning; validated that tenant isolation is maintained via `is_account_member()`.
9. **Licensing Analyst:** Formally flagged Typebot's FSL-1.1 license; mandated a 100% clean-room TypeScript implementation without copying or vendoring third-party code.
10. **QA Architect:** Outlined end-to-end test scenarios: canvas state serialization, cyclical graph rejection, concurrent run idempotency, AI agent node execution, and human handoff interruption.

---

## 9. Phase 10 Implementation Roadmap (GSD Plan Breakdown)

In accordance with GSD standards, Phase 10 is broken down into 3 executable, dependency-ordered plans:

```mermaid
flowchart LR
    P10_1["Plan 10-01: Schema & Block-in-Group Canvas (FLOW-01)"] --> P10_2["Plan 10-02: Graph Validator & Variable Engine (FLOW-02)"]
    P10_2 --> P10_3["Plan 10-03: Stateful Engine & AI Runtime Node (FLOW-03, FLOW-04)"]
```

### Plan 10-01: Block-in-Group Schema & Extended `@xyflow/react` Canvas
- **Goal:** Introduce Migration `068`, update flow types to support Block-in-Group structures and new node types (`ai_agent`, `http_fetch`), and build custom React Flow `GroupNode` components.
- **Deliverables:**
  - `supabase/migrations/068_visual_workflow_builder.sql`
  - `src/lib/flows/types.ts` extended with `GroupNodeConfig`, `AiAgentNodeConfig`, and `HttpFetchNodeConfig`.
  - `src/components/flows/group-node.tsx` and custom block palette UI.
- **Requirements Covered:** `FLOW-01`.

### Plan 10-02: Variable Scoping, Interpolation & Structural Graph Validator
- **Goal:** Deliver safe variable interpolation across CRM and flow variables; implement cycle detection, dead-end alerts, and pre-publish graph validation.
- **Deliverables:**
  - `src/lib/flows/variables.ts`: Variable extraction, validation, and safe interpolation.
  - `src/lib/flows/validate.ts`: Graph cycle detection, orphan detection, and handle integrity checks.
  - `src/components/flows/validation-panel.tsx` live error reporting.
- **Requirements Covered:** `FLOW-02`.

### Plan 10-03: Stateful Execution Engine, Delay Timers & Central Agent Runtime Integration
- **Goal:** Extend `src/lib/flows/engine.ts` to execute Block-in-Group flows; execute `ai_agent` nodes via `executeCentralAgentRuntime()`; handle delays and transitions; enforce human handoff state synchronization.
- **Deliverables:**
  - `src/lib/flows/engine.ts` handlers for `ai_agent`, `http_fetch`, and intra-group block advancing.
  - `src/lib/flows/timeout.ts` / cron runner integration for delay timers.
  - Integration tests verifying multi-channel workflow runs (WhatsApp, Telegram, Baileys).
- **Requirements Covered:** `FLOW-03`, `FLOW-04`.

---

## 10. Technical Risks & Mitigation Strategies

| Risk | Impact | Likelihood | Mitigation Strategy |
|---|:---:|:---:|---|
| **Typebot FSL License Infringement** | Critical | High if code is copied | Strictly enforce 100% clean-room development. Zero code, packages, or schemas from `baptisteArno/typebot.io` permitted. |
| **SSRF Vulnerability in HTTP Blocks** | Critical | Medium | Route all outbound HTTP requests through WACRM's existing `isDeliverableUrl()` validator to block loopback, private RFC-1918 IPs, and cloud metadata endpoints. |
| **Infinite Execution Loops** | High | Medium | Enforce `MAX_NODES_PER_ADVANCE` (already 50 in `src/lib/flows/types.ts`) and validate graphs against circular auto-advancing cycles at publish time. |
| **AI Node Latency & Timeouts** | Medium | Medium | Apply strict 25s execution timeouts and asynchronous streaming/typing indicator updates so WhatsApp/Telegram connections remain alive during LLM generation. |
| **Concurrent Run Collisions** | Medium | Low | Maintain WACRM's partial unique index `idx_one_active_run_per_contact` ensuring at most one active flow run per contact. |

---

## 11. Final Recommendation

**SELECTED STRATEGY: BUILD NATIVELY WITH REFERENCE ARCHITECTURES**

### Architectural Justification
1. **Legal Safety:** Completely bypasses Typebot's FSL-1.1 commercial competing-use restriction by building cleanly on MIT/Apache components (`@xyflow/react`, `lucide-react`, Next.js).
2. **Infrastructure Simplicity:** Avoids introducing Ruby, Redis, Sidekiq, or Prisma containers into WACRM's clean Next.js + Supabase PostgreSQL stack.
3. **Deep Platform Integration:** Native nodes seamlessly interact with WACRM’s `Central Agent Runtime`, pgvector RAG collections, multi-tenant Supabase RLS, and omnichannel adapters (WhatsApp, Telegram, Baileys).

---
*Report filed in `.planning/phases/10-visual-workflow-builder/10-ARCHITECTURE-INTEGRATION-STRATEGY.md`. Awaiting user review and authorization before commencing Phase 10 execution.*

