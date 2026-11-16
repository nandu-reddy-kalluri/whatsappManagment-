# WACRM Phase 10 — Track A: Acceptance Criteria & Quality Gates
**Objective Verification Gates, Automated Test Protocols & Production Readiness Criteria**

---

## 1. Overview

This document specifies the mandatory acceptance criteria, automated test suites, and operational quality gates required to sign off on **Phase 10: Track A (Full Typebot Integration)**. Every gate must be objectively satisfied before production release.

---

## 2. Gate-by-Gate Acceptance Criteria

### Gate 1: Legal & Licensing Authorization
- [ ] **Criterion 1.1:** A legally binding commercial license agreement or commercial OEM contract is executed between the WACRM entity and Baptiste Arnaud / Typebot.
- [ ] **Criterion 1.2:** The agreement explicitly authorizes commercial SaaS exploitation, derivative works, and white-labeling under WACRM branding.
- [ ] **Criterion 1.3:** Third-party attribution documentation is updated in WACRM legal disclosures.

### Gate 2: Database Schema & Multi-Tenant Isolation
- [ ] **Criterion 2.1:** Migration `068_typebot_workflow_builder.sql` applies cleanly on top of migration `067` without modifying historical migrations `001`–`067`.
- [ ] **Criterion 2.2:** All Typebot tables (`typebot_workflows`, `typebot_results`, `typebot_logs`) enforce PostgreSQL Row-Level Security (RLS) via `is_account_member(workspace_id)`.
- [ ] **Criterion 2.3:** Automated cross-tenant penetration test proves Tenant A cannot read, edit, or delete workflows or results belonging to Tenant B via direct API or database calls (404/403 enforced).

### Gate 3: Visual Canvas & Builder Ergonomics
- [ ] **Criterion 3.1:** The builder loads smoothly inside WACRM dashboard route `/flows/[id]/edit` under the unified navigation header.
- [ ] **Criterion 3.2:** Dragging and dropping groups and blocks functions smoothly with 60 FPS canvas performance.
- [ ] **Criterion 3.3:** Adding sequential blocks inside a Group container does not generate unnecessary edges, maintaining a clean visual canvas.
- [ ] **Criterion 3.4:** Edges can be wired from block outgoing handles to target groups and persist across browser reloads.
- [ ] **Criterion 3.5:** Variable interpolation picker allows inserting `{{contact.name}}`, `{{flow.var}}`, and `{{ai.result}}` with auto-complete.
- [ ] **Criterion 3.6:** Publish button snapshots the workflow, updating live execution without corrupting historical draft versions.

### Gate 4: Execution Engine & Omnichannel Dispatch
- [ ] **Criterion 4.1:** An inbound WhatsApp message matching a flow keyword starts an active run in `flow_runs`.
- [ ] **Criterion 4.2:** Bubble blocks containing text, image, and document URLs dispatch successfully via Meta Graph API and Telegram Bot API.
- [ ] **Criterion 4.3:** Buttons input blocks compile to Meta Interactive Quick Reply messages (up to 3 buttons) and Telegram inline keyboards.
- [ ] **Criterion 4.4:** List input blocks compile to Meta Interactive Sectioned List menus (up to 10 rows).
- [ ] **Criterion 4.5:** The engine suspends execution upon sending an interactive prompt and resumes upon receiving the customer's reply.
- [ ] **Criterion 4.6:** Concurrent inbound messages for the same contact collide safely on PostgreSQL row locks without duplicate run creation.

### Gate 5: Central Agent Runtime (CAR) AI Integration
- [ ] **Criterion 5.1:** Workflows containing an AI Agent block invoke `executeCentralAgentRuntime()` directly in-process.
- [ ] **Criterion 5.2:** CAR successfully executes vector retrieval across authorized pgvector `knowledge_chunks` collections and cites sources.
- [ ] **Criterion 5.3:** CRM tools (e.g. check invoice status, update tag) execute within the 5000ms sandbox timeout.
- [ ] **Criterion 5.4:** Financial telemetry logs exact prompt/completion tokens and estimated USD cost to `ai_usage_log`.
- [ ] **Criterion 5.5:** Per-turn cost ceilings (`$0.10` USD) and timeout bounds (`25s`) are strictly respected.

### Gate 6: Human Handoff & Collaborative Inbox Integration
- [ ] **Criterion 6.1:** Handoff block execution transitions the conversation to `waiting_for_human` using stored procedure `transition_conversation_state`.
- [ ] **Criterion 6.2:** The conversation immediately appears in the Unified Inbox with the amber "Waiting for Agent" status badge.
- [ ] **Criterion 6.3:** Outgoing bot auto-replies are strictly suppressed while the conversation is in `waiting_for_human` or `human_active`.
- [ ] **Criterion 6.4:** Clicking "Resume AI" in the message thread transitions status back to `ai_active` and unpauses workflow execution.
- [ ] **Criterion 6.5:** All handoff transitions and private notes are recorded sequentially in `contact_timeline_events`.

### Gate 7: Security & Vulnerability Hardening
- [ ] **Criterion 7.1 (SSRF):** HTTP Request blocks attempting to fetch `http://169.254.169.254`, `http://localhost`, or `http://10.0.0.1` are blocked by `isDeliverableUrl()` with `400 Bad Request`.
- [ ] **Criterion 7.2 (Script Sandbox):** Custom Script blocks attempting to access `process.env`, `require()`, or the filesystem fail immediately. Scripts running longer than 500ms are terminated.
- [ ] **Criterion 7.3 (Infinite Loops):** Workflows with auto-advancing circular loops terminate safely at `MAX_STEPS_PER_TURN = 50`.
- [ ] **Criterion 7.4 (Secrets Protection):** API keys and webhook credentials are never returned in plain text to the client canvas.

### Gate 8: Full Regression & Release Verification
- [ ] **Vitest Test Suite:** Complete workspace test suite passes with **100% green tests** (`npx vitest run`, 2,397+ tests passing).
- [ ] **TypeScript Compilation:** `npm run typecheck` exits with **code 0** (zero type errors).
- [ ] **ESLint Quality Check:** `npx eslint` exits with **code 0** (zero lint errors).
- [ ] **Production Build:** `npm run build` succeeds with all static and dynamic routes cleanly compiled under Turbopack.

---

## 3. Final Sign-Off Authority

Upon successful execution of all automated tests and verification against these 8 gates:
1. **Lead Architect:** Signs off on system topology, runtime contracts, and release readiness.
2. **Security Engineer:** Signs off on SSRF defenses, V8 sandboxing, and tenant isolation.
3. **QA Engineer:** Signs off on feature parity test results and regression pass.
4. **Legal Counsel / Licensing Specialist:** Confirms commercial agreement is executed and active.

