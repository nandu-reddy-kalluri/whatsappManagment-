# WACRM Phase 10 — Track A: Implementation Roadmap
**Wave-Based GSD Plan Breakdown, Milestone Schedules & Rollback Safeguards**

---

## 1. Roadmap Architecture

The implementation of **Track A: Full Typebot Integration** is organized into **five sequential execution waves**, each gated by strict quality criteria and automated verification suites.

```mermaid
flowchart TD
    W1["Wave 1: Legal Gate & Subsystem Foundation"] --> W2["Wave 2: Schema Migration & Auth/Navigation Bridge"]
    W2 --> W3["Wave 3: Central Agent Runtime & Channel Ingress Adapters"]
    W3 --> W4["Wave 4: CRM Pipeline & Collaboration Nodes"]
    W4 --> W5["Wave 5: Security Hardening & Acceptance Gates"]
```

---

## 2. Wave-by-Wave GSD Plan Breakdown

### Wave 1: Legal Gate & Subsystem Workspace Foundation
- **Mandatory Prerequisite:** Execution of commercial relicensing agreement with Typebot licensor (Baptiste Arnaud) per `10-LICENSING-ASSESSMENT.md`.
- **Plan 10-01A: Legal Verification & Workspace Monorepo Initialization**
  - Verify executed license terms, store license documentation in project compliance records.
  - Setup internal package boundary (`packages/typebot-builder`, `packages/typebot-engine`, `packages/typebot-schemas`) with strict dependency sandboxing.
  - Configure workspace build pipelines without introducing circular dependencies into Next.js 16.
  - *Verification:* `npm run build` succeeds; zero changes to existing WACRM runtime code.

### Wave 2: Schema Migration & Unified Auth/Navigation Bridge
- **Plan 10-02A: Additive Database Migration & Prisma/Supabase Co-location**
  - Author local additive migration `supabase/migrations/068_typebot_workflow_builder.sql`.
  - Establish `typebot` PostgreSQL schema or co-located tables with foreign key to `accounts(id)`.
  - Add RLS policies enforcing `is_account_member(workspace_id)`.
  - Setup Prisma client configured to connect to Supabase database without conflicting with `@supabase/ssr`.
  - *Verification:* Automated migration tests pass; multi-tenant RLS isolation verified with test tenant IDs.
- **Plan 10-03A: Auth Bridge & Embedded Builder Shell**
  - Implement JWT token exchange: Supabase session $\leftrightarrow$ Typebot workspace session.
  - Mount Typebot Builder UI within WACRM modular shell under `/flows/[id]/edit`.
  - Apply WACRM design tokens (Tailwind CSS colors, dark/light theme alignment, Inter typography).
  - *Verification:* User logs in via WACRM, navigates to `/flows`, opens builder, edits workflow, and saves changes.

### Wave 3: Central Agent Runtime & Channel Ingress Adapters
- **Plan 10-04A: WACRM AI Agent Forge Block**
  - Build custom Typebot Forge integration block for WACRM Central Agent Runtime (`src/lib/ai/runtime/engine.ts`).
  - Wire block configuration: Agent selector, model override, knowledge collection multi-select, and tool authorization.
  - Implement execution handler calling `executeCentralAgentRuntime()` with turn cost telemetry and memory loading.
  - *Verification:* Workflow executes AI block, retrieves vector knowledge from pgvector, and stores response in variable.
- **Plan 10-05A: Omnichannel Ingress & Interactive Component Compiler**
  - Build channel message compiler translating Typebot bubbles/inputs to WhatsApp Cloud API interactive messages (buttons/lists) and Telegram inline keyboards.
  - Wire inbound webhooks (`/api/whatsapp/webhook`, `/api/telegram/webhook`, `/api/baileys/inbound`) to wake active Typebot sessions.
  - *Verification:* End-to-end WhatsApp and Telegram test conversations advance through multi-step workflows.

### Wave 4: CRM Pipeline & Collaboration Nodes
- **Plan 10-06A: CRM Data Exchange Blocks**
  - Build native blocks for Contact Lookup, Update Custom Field, Add Tag, and Create Pipeline Deal.
  - Bind workflow variables (`{{flow.user_budget}}`) to CRM deal values.
  - Audit all workflow mutations into `contact_timeline_events`.
  - *Verification:* Workflow run updates contact profile and logs timeline event.
- **Plan 10-07A: Human Handoff State Machine Integration**
  - Build native Handoff block calling `transitionConversationState('waiting_for_human')`.
  - Automatically suppress bot engine execution when human operator claims conversation in Unified Inbox.
  - Wire AI Resumption button in Inbox to re-enable workflow execution.
  - *Verification:* Workflow transfers conversation, displays in inbox "Waiting for Agent", and suspends bot replies.

### Wave 5: Security Hardening & Acceptance Gates
- **Plan 10-08A: SSRF, Sandbox & Security Hardening**
  - Integrate `isDeliverableUrl()` into HTTP Request blocks to block private IPs and cloud metadata.
  - Implement isolated V8 sandbox for Custom Script blocks with 500ms timeout.
  - Enforce per-turn step caps (`MAX_STEPS_PER_TURN = 50`) and financial ceilings.
  - *Verification:* Security penetration tests against SSRF, infinite loops, and script escapes.
- **Plan 10-09A: Full Quality Gate & Final Release Acceptance**
  - Run full workspace test suite (Vitest).
  - Run TypeScript typecheck across all apps and packages.
  - Run ESLint analysis.
  - Run Next.js production build (`next build`).
  - *Verification:* 100% green test suite, zero type errors, zero lint errors, production build succeeds.

---

## 3. Risk Triggers & Rollback Safeguards

| Failure Mode | Trigger Condition | Rollback Action |
|---|---|---|
| **Licensing Stalemate** | Commercial license cannot be agreed upon with licensor. | Terminate Track A immediately; pivot to clean-room native implementation (Track B / `10-ARCHITECTURE-INTEGRATION-STRATEGY.md`). |
| **Prisma Connection Pooling Exhaustion** | Typebot queries exhaust Supabase Postgres connection pool. | Configure Prisma with Supabase Transaction Pooler (port 6543) and set `connection_limit = 10`. |
| **Next.js 16 Bundler Incompatibility** | Legacy Typebot React components fail under React 19 / Turbopack. | Isolate builder as a standalone micro-frontend or sub-app served on internal port and proxied via Next.js rewrite. |

