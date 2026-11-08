# Roadmap: Unified AI Agent Platform

## Overview

The Unified AI Agent Platform is built incrementally upon the proven WACRM foundation. Development begins with Phase 0 (Repository Audit and Architecture Approval) and moves systematically through platform foundation, provider management, agent creation, the central agent runtime, knowledge retrieval (RAG), messaging adapters (WhatsApp Cloud API, Telegram, Baileys), unified communication, visual workflow automation, smart routing, analytics, and final hardening.

## Phases

- [ ] **Phase 0: Repository Audit and Architecture** - Deep inspection of WACRM, architecture decision records, and dependency boundaries.
- [ ] **Phase 1: Platform Foundation** - Unified navigation, shared UI layout, settings foundation, and system diagnostics.
- [ ] **Phase 2: Provider Management and Model Hub** - Multi-provider connections, encrypted credentials, model catalog, and comparison playground.
- [ ] **Phase 3: Agent Builder** - Multi-agent management, prompt editor, tool assignments, memory, and versioning.
- [ ] **Phase 4: Central Agent Runtime** - Central execution pipeline, agent version resolution, tool execution, and prompt injection defense.
- [ ] **Phase 5: Knowledge and RAG** - Multi-format document ingestion, semantic chunking, pgvector hybrid search, and RAG evaluation.
- [ ] **Phase 6: Official WhatsApp Integration** - Meta Cloud API adapter to Central Runtime, 24-hour window enforcement, and voice transcription.
- [ ] **Phase 7: Telegram Integration** - Telegram Bot API adapter to Central Runtime, webhook setup, and media handling.
- [ ] **Phase 8: Baileys Experimental Integration** - Isolated worker process, QR pairing, reconnection lifecycle, and risk disclosure.
- [ ] **Phase 9: Unified Inbox and CRM Enhancements** - Multi-channel conversation views, human handoff state machine, and customer timeline.
- [ ] **Phase 10: Workflow Builder** - XYFlow drag-and-drop builder extension, AI Agent nodes, and backend stateful execution.
- [ ] **Phase 11: Smart Model Routing and Advanced AI** - Dynamic routing policies, cost/latency optimization, and automated provider fallbacks.
- [ ] **Phase 12: Analytics and Monitoring** - Granular token/cost accounting, operational execution tracing, and budget thresholds.
- [ ] **Phase 13: Final Product Hardening** - Security review, performance benchmarks, regression testing, and deployment runbooks.

---

## Phase Details

### Phase 0: Repository Audit and Architecture
**Goal**: Perform a comprehensive audit of WACRM, document feature-to-codebase mapping, resolve open architectural decisions, and secure architecture approval before feature development.
**Depends on**: Nothing (Starting phase)
**Requirements**: AUDIT-01, AUDIT-02, AUDIT-03, AUDIT-04, AUDIT-05
**Success Criteria**:
  1. Complete feature-to-codebase mapping documented and verified against running code.
  2. Architectural decision records (ADRs) completed for provider abstraction, background worker, vector storage, and encryption.
  3. Repository audit and architecture deliverables submitted and approved at the Phase 0 gate.
**Plans**: 2 plans
- [ ] 00-01: Comprehensive WACRM codebase audit, module classification, and feature mapping.
- [ ] 00-02: Architectural decision records (ADRs) and Phase 0 approval gate documentation.

### Phase 1: Platform Foundation
**Goal**: Establish a unified, responsive platform shell with top-level navigation, diagnostic health checks, and shared error boundaries.
**Depends on**: Phase 0
**Requirements**: PLAT-01, PLAT-02, PLAT-03, PLAT-04
**Success Criteria**:
  1. Top-level navigation seamlessly connects all 10 platform modules.
  2. System health dashboard displays live status for database, AI providers, and messaging connections.
  3. Server logs include structured correlation IDs for end-to-end tracing.
**Plans**: 2 plans
- [ ] 01-01: Top-level navigation and shared dashboard layout shell.
- [ ] 01-02: System health diagnostics, structured logging, and error state foundations.

### Phase 2: Provider Management and Model Hub
**Goal**: Allow users to connect multiple AI providers with encrypted credentials, explore an up-to-date model catalog, and compare models side by side.
**Depends on**: Phase 1
**Requirements**: PROV-01, PROV-02, MODL-01, MODL-02, MODL-03, MODL-04
**Success Criteria**:
  1. Users can add and validate credentials for OpenAI, Anthropic, Gemini, DeepSeek, Groq, Together, and Ollama.
  2. All provider keys are stored encrypted at rest via AES-256-GCM.
  3. Model Catalog displays capabilities and token pricing with filter controls.
  4. Playground allows side-by-side prompt execution with comparative latency and cost reporting.
**Plans**: 3 plans
- [ ] 02-01: Multi-provider credential management and connection validation.
- [ ] 02-02: Model Catalog and timestamped pricing database.
- [ ] 02-03: Model Playground and side-by-side comparison engine.

### Phase 3: Agent Builder
**Goal**: Provide a complete interface to create, configure, version, and test reusable AI agents.
**Depends on**: Phase 2
**Requirements**: AGNT-01, AGNT-02, AGNT-03, AGNT-04, AGNT-05, AGNT-06, AGNT-07
**Success Criteria**:
  1. Users can create and configure agents with custom avatars, descriptions, and system instructions.
  2. Pre-built agent templates can be instantiated and customized.
  3. Agent configurations support tool assignments, multilingual instructions (EN/TE/HI), and memory settings.
  4. Changes generate immutable agent versions, and the agent playground runs interactive tests with tool trace inspection.
**Plans**: 3 plans
- [ ] 03-01: Agent schema, CRUD operations, and pre-built template library.
- [ ] 03-02: Rich system prompt editor, tool permission manager, and multilingual configuration.
- [ ] 03-03: Agent versioning engine and interactive Agent Playground.

### Phase 4: Central Agent Runtime
**Goal**: Build the unified execution engine that executes every configured agent across all channels.
**Depends on**: Phase 3
**Requirements**: RNTM-01, RNTM-02, RNTM-03, RNTM-04, RNTM-05, RNTM-06
**Success Criteria**:
  1. Shared runtime handles agent/version resolution and executes models with tool calls.
  2. Conversation context and memory are preserved without cross-conversation leakage.
  3. Prompt injection protections treat customer input and retrieved context as untrusted.
  4. Exact token usage and estimated costs are persisted per execution.
  5. Human handoff triggers pause agent execution predictably.
**Plans**: 3 plans
- [ ] 04-01: Core execution pipeline, conversation resolver, and version pinning.
- [ ] 04-02: Server-side tool execution sandbox and prompt injection defenses.
- [ ] 04-03: Memory context management, usage logging, and handoff signaling.

### Phase 5: Knowledge and RAG
**Goal**: Allow users to upload multi-format documents and equip agents with grounded vector retrieval.
**Depends on**: Phase 4
**Requirements**: KNOW-01, KNOW-02, KNOW-03, KNOW-04, KNOW-05
**Success Criteria**:
  1. Documents in PDF, DOCX, CSV, TXT, and Markdown are parsed, cleaned, and chunked.
  2. Embeddings are stored in Supabase pgvector with configurable similarity thresholds.
  3. Agent Runtime retrieves relevant chunks with source citations.
  4. Standardized RAG evaluation test set verifies retrieval accuracy and answer grounding.
**Plans**: 3 plans
- [ ] 05-01: Document ingestion pipeline and text extraction workers.
- [ ] 05-02: Vector embedding generation, collection management, and hybrid retrieval.
- [ ] 05-03: Agent Runtime RAG integration and evaluation dataset verification.

### Phase 6: Official WhatsApp Integration
**Goal**: Connect official WhatsApp Business Cloud API webhooks and outbound messaging to the Central Agent Runtime.
**Depends on**: Phase 4
**Requirements**: WABA-01, WABA-02, WABA-03, WABA-04, WABA-05
**Success Criteria**:
  1. Inbound WhatsApp messages route through the Central Agent Runtime with deduplication and debouncing.
  2. 24-hour customer service window is strictly enforced with approved template fallback.
  3. Inbound voice notes are transcribed and processed by the agent.
  4. Operator can take over conversations, immediately pausing AI responses.
**Plans**: 3 plans
- [ ] 06-01: WhatsApp Cloud API adapter and Central Runtime event pipeline.
- [ ] 06-02: 24-hour service window policy, template fallback, and debouncing.
- [ ] 06-03: Voice note transcription pipeline and human handoff controls.

### Phase 7: Telegram Integration
**Goal**: Connect Telegram bots to the platform via the Central Agent Runtime.
**Depends on**: Phase 4
**Requirements**: TG-01, TG-02, TG-03
**Success Criteria**:
  1. Telegram bot tokens can be configured and webhooks registered.
  2. Inbound Telegram messages route through the Central Agent Runtime.
  3. Outbound text and media messages dispatch reliably with error handling.
**Plans**: 2 plans
- [ ] 07-01: Telegram Bot adapter, webhook setup, and conversation mapper.
- [ ] 07-02: Telegram media dispatch, retry policies, and runtime integration.

### Phase 8: Baileys Experimental Integration
**Goal**: Provide an optional, experimental WhatsApp Web client using Baileys running in an isolated worker process.
**Depends on**: Phase 6
**Requirements**: BAIL-01, BAIL-02, BAIL-03, BAIL-04
**Success Criteria**:
  1. Baileys runs in a dedicated background worker process separate from Next.js serverless routes.
  2. QR code displays for device pairing, and credentials persist securely.
  3. Reconnection lifecycle handles network interruptions cleanly.
  4. UI presents explicit risk disclosures and feature-flag controls.
**Plans**: 2 plans
- [ ] 08-01: Dedicated Baileys worker process, socket manager, and session persistence.
- [ ] 08-02: QR pairing UI, risk disclosure modal, and Central Runtime adapter.

### Phase 9: Unified Inbox and CRM Enhancements
**Goal**: Unify conversations across WhatsApp (Cloud + Baileys) and Telegram in a single interface with customer context.
**Depends on**: Phase 6, Phase 7
**Requirements**: INBX-01, INBX-02, INBX-03, CRM-01
**Success Criteria**:
  1. Conversations from all connected channels are browsable in a unified inbox.
  2. Operators can view agent status badges, send manual replies, and transition handoff states.
  3. Contact profiles display conversation history, custom fields, and CRM pipeline status.
**Plans**: 2 plans
- [ ] 09-01: Unified inbox multi-channel thread view and manual reply override.
- [ ] 09-02: Human handoff state machine and CRM customer profile timeline.

### Phase 10: Workflow Builder
**Goal**: Extend WACRM's visual flow builder with drag-and-drop AI Agent nodes, conditional branching, and stateful execution.
**Depends on**: Phase 4
**Requirements**: FLOW-01, FLOW-02, FLOW-03, FLOW-04
**Success Criteria**:
  1. XYFlow canvas provides Trigger, Message, AI Agent, Logic, and Integration nodes.
  2. Graph validation blocks orphaned nodes and malformed connections.
  3. Execution engine supports persistent state, retries, and resume after customer reply.
  4. AI Agent nodes invoke the Central Agent Runtime.
**Plans**: 3 plans
- [ ] 10-01: XYFlow canvas extension with AI Agent and logic node palettes.
- [ ] 10-02: Graph validation, version publishing, and execution state persistence.
- [ ] 10-03: Stateful workflow execution engine and Central Runtime integration.

### Phase 11: Smart Model Routing and Advanced AI
**Goal**: Dynamically select models based on cost, latency, task type, or provider availability.
**Depends on**: Phase 4
**Requirements**: ROUT-01, ROUT-02, ROUT-03
**Success Criteria**:
  1. Routing policies (lowest cost, fastest latency, quality preference, capability match) execute accurately.
  2. Automated fallback reroutes requests upon provider failure.
  3. Routing decisions are logged with visible operator explanations.
**Plans**: 2 plans
- [ ] 11-01: Smart Model Router policy engine and capability matcher.
- [ ] 11-02: Fallback routing, latency benchmarking, and decision logging.

### Phase 12: Analytics and Monitoring
**Goal**: Provide granular visibility into AI spending, token consumption, and system performance.
**Depends on**: Phase 4, Phase 9
**Requirements**: ANLY-01, ANLY-02, ANLY-03, ANLY-04
**Success Criteria**:
  1. Analytics dashboard displays token consumption and estimated costs by model, agent, and channel.
  2. Execution tracing visualizes latency waterfalls, tool calls, and error details.
  3. Budget threshold alerts warn operators before cost limits are exceeded.
**Plans**: 2 plans
- [ ] 12-01: AI cost accounting, token metrics, and channel analytics dashboard.
- [ ] 12-02: Execution tracing waterfall, log viewer, and budget alert system.

### Phase 13: Final Product Hardening
**Goal**: Conduct rigorous security verification, performance testing, and operational readiness checks.
**Depends on**: Phase 1 through 12
**Requirements**: HARD-01, HARD-02, HARD-03
**Success Criteria**:
  1. Security audit verifies SSRF defenses, RLS policies, and secret isolation.
  2. Full automated test suite passes with zero regressions.
  3. Complete operational runbook and deployment documentation delivered.
**Plans**: 2 plans
- [ ] 13-01: End-to-end security audit, penetration tests, and RLS validation.
- [ ] 13-02: Performance stress testing, regression validation, and production runbooks.
