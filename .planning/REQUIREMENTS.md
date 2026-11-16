# Requirements: Unified AI Agent Platform

**Defined:** 2026-11-08  
**Core Value:** Build once, configure properly, manage centrally, and extend continuously: execute and monitor reusable AI agents connected to multiple LLM providers, knowledge bases, and authorized tools across WhatsApp and Telegram.

## v1 Requirements

Requirements for full product release across Phases 0–13.

### Phase 0: Repository Audit & Architecture

- [x] **AUDIT-01**: Complete feature-to-codebase mapping of existing WACRM modules.
- [x] **AUDIT-02**: Architectural decision record for AI provider abstraction (Vercel AI SDK vs LiteLLM vs modular native).
- [x] **AUDIT-03**: Architectural decision record for background worker & queue selection (pg-boss vs worker process).
- [x] **AUDIT-04**: Architectural decision record for vector dimensions and embedding models.
- [x] **AUDIT-05**: Documented approval gates for subsequent implementation phases.

### Phase 1: Platform Foundation

- [ ] **PLAT-01**: Unified top-level navigation connecting Dashboard, AI Hub, Agents, Workflows, Communication, Knowledge, CRM, Analytics, System, and Settings.
- [ ] **PLAT-02**: System health diagnostic dashboard checking Supabase DB, AI providers, WhatsApp connection, and worker status.
- [ ] **PLAT-03**: Structured server logging and correlation IDs for request tracking.
- [ ] **PLAT-04**: Consistent UI states across all modules (loading, empty, error, disabled, confirmation).

### Phase 2: Provider Management & Model Hub

- [x] **PROV-01**: Centralized AI provider management supporting OpenAI, Anthropic, Google Gemini, DeepSeek, Mistral, Groq, Together AI, and Ollama.
- [x] **PROV-02**: Server-side AES-256-GCM credential encryption and connection testing for each provider.
- [x] **MODL-01**: Searchable Model Catalog with capability filtering (context window, tool calling, vision, reasoning).
- [x] **MODL-02**: Timestamped pricing database for input, output, and cached tokens.
- [x] **MODL-03**: Side-by-side Model Comparison tool with latency, cost, and output comparison.
- [x] **MODL-04**: Model Playground supporting temperature, max tokens, streaming, and execution parameters.

### Phase 3: AI Agent Builder

- [x] **AGNT-01**: Multi-agent CRUD supporting avatar, name, description, role, and system instructions.
- [x] **AGNT-02**: Agent template library (Customer Support, Sales, Booking, Research, Custom).
- [x] **AGNT-03**: System prompt editor with context variable interpolation and version comparison.
- [x] **AGNT-04**: Tool permission assignment per agent (HTTP requests, DB functions, workflow triggers).
- [x] **AGNT-05**: Multilingual agent configuration supporting English, Telugu, and Hindi language behavior.
- [x] **AGNT-06**: Immutable agent versioning with conversation version pinning.
- [x] **AGNT-07**: Interactive Agent Playground with tool call inspection and execution traces.

### Phase 4: Central Agent Runtime

- [x] **RNTM-01**: Unified execution pipeline receiving input from channel adapters, resolving agent and pinned version.
- [x] **RNTM-02**: Conversation state and memory management (current turn, session memory, persistent history).
- [x] **RNTM-03**: Server-side tool execution pipeline with permission checking and timeout controls.
- [x] **RNTM-04**: Prompt injection defense layer treating customer input, retrieved chunks, and tool outputs as untrusted.
- [x] **RNTM-05**: Accurate token consumption recording and cost estimation per execution.
- [x] **RNTM-06**: Human handoff detection and execution pausing.

### Phase 5: Knowledge Base & RAG

- [x] **KNOW-01**: Multi-format document ingestion pipeline (PDF, DOCX, CSV, TXT, Markdown).
- [x] **KNOW-02**: Document text extraction, semantic chunking, and metadata attribution.
- [x] **KNOW-03**: Vector embeddings generation and pgvector storage.
- [x] **KNOW-04**: Hybrid retrieval engine with configurable top-K, similarity thresholds, and source citation.
- [x] **KNOW-05**: Standardized RAG evaluation dataset with repeatable recall/precision verification.

### Phase 6: Official WhatsApp Cloud API Integration

- [x] **WABA-01**: WhatsApp Cloud API adapter connecting incoming webhooks to the Central Agent Runtime.
- [x] **WABA-02**: Message deduplication and conversation debouncing.
- [x] **WABA-03**: Strict 24-hour customer service messaging window enforcement and template fallback.
- [x] **WABA-04**: Inbound voice note transcription pipeline (Audio download → Transcription → Runtime).
- [x] **WABA-05**: Seamless human operator handoff with AI pause and resume controls.

### Phase 7: Telegram Bot Integration

- [x] **TG-01**: Telegram Bot API configuration and webhook verification.
- [x] **TG-02**: Telegram channel adapter routing inbound messages to Central Agent Runtime.
- [x] **TG-03**: Telegram outgoing message dispatch, media handling, and error retry.

### Phase 8: Baileys WhatsApp Web Integration

- [x] **BAIL-01**: Isolated long-lived background worker managing Baileys WebSocket lifecycle.
- [x] **BAIL-02**: QR code generation, pairing flow, and secure session credential persistence.
- [x] **BAIL-03**: Reconnection and disconnect event handling with health reporting.
- [x] **BAIL-04**: Feature flag gating and explicit unofficial client risk disclosure.

### Phase 9: Unified Inbox & CRM

- [x] **INBX-01**: Unified conversation list aggregating WhatsApp (Cloud + Baileys) and Telegram.
- [x] **INBX-02**: Real-time conversation thread with agent status badges and manual reply overrides.
- [x] **INBX-03**: Human handoff state machine (AI Active, Waiting for Human, Human Active, Resolved).
- [x] **CRM-01**: Customer contact profiles, custom fields, tags, and conversation timeline.

### Phase 10: Visual Workflow Builder

- [x] **FLOW-01**: XYFlow drag-and-drop editor with Trigger, Message, AI Agent, Logic, and Integration nodes.
- [x] **FLOW-02**: Graph structural validation preventing orphaned nodes and circular deadlocks.
- [x] **FLOW-03**: Backend workflow execution engine with persistent run states, retries, and delay timers.
- [x] **FLOW-04**: Integration of AI Agent nodes directly into Central Agent Runtime.

### Phase 11: Smart Model Router

- [x] **ROUT-01**: Configurable routing policies (Lowest Cost, Fastest Response, Quality Preferred, Balanced).
- [x] **ROUT-02**: Capability-based model matching and automated fallback routing on provider failure.
- [x] **ROUT-03**: Decision logging allowing operators to inspect why a specific model was chosen.

### Phase 12: Analytics & Monitoring

- [x] **ANLY-01**: Real-time analytics dashboard for token usage, estimated costs, and request volume.
- [x] **ANLY-02**: Cost breakdown by provider, model, agent, and conversation channel.
- [x] **ANLY-03**: Detailed execution tracing with latency waterfall and error diagnostics.
- [x] **ANLY-04**: Budget threshold alert notifications.

### Phase 13: Final Product Hardening

- [x] **HARD-01**: End-to-end security audit (SSRF protection, RLS verification, credential isolation).
- [x] **HARD-02**: Comprehensive regression and automated test pass across all modules.
- [x] **HARD-03**: Disaster recovery runbook and production deployment documentation.

---

## Out of Scope (Deferred Features)

| Feature | Reason |
|---------|--------|
| Public Agent REST API | Deferred until internal runtime and security models are fully verified |
| External Website Embed Widget | Deferred to post-v1 expansion |
| External Agent SDK | Deferred to post-v1 expansion |
| Public Marketplace & SaaS Billing | Platform core and self-hosted stability prioritized |
| Multi-Tenant Org Hierarchies | Supabase single/shared account model suffices for initial release |

---

## Traceability Matrix

| Requirement | Phase | Status |
|-------------|-------|--------|
| AUDIT-01 – AUDIT-05 | Phase 0 | Complete |
| PLAT-01 – PLAT-04 | Phase 1 | Complete |
| PROV-01 – PROV-02, MODL-01 – MODL-04 | Phase 2 | Complete |
| AGNT-01 – AGNT-07 | Phase 3 | Complete |
| RNTM-01 – RNTM-06 | Phase 4 | Complete |
| KNOW-01 – KNOW-05 | Phase 5 | Complete |
| WABA-01 – WABA-05 | Phase 6 | Complete |
| TG-01 – TG-03 | Phase 7 | Complete |
| BAIL-01 – BAIL-04 | Phase 8 | Complete |
| INBX-01 – INBX-03, CRM-01 | Phase 9 | Complete |
| FLOW-01 – FLOW-04 | Phase 10 | Complete |
| ROUT-01 – ROUT-03 | Phase 11 | Complete |
| ANLY-01 – ANLY-04 | Phase 12 | Complete |
| HARD-01 – HARD-03 | Phase 13 | Complete |

