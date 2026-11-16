# Phase 12: Analytics & Monitoring — Context & Architecture Blueprint

**Phase**: 12 — Analytics & Monitoring  
**Timestamp**: 2026-11-12T21:20:00Z  
**Status**: In Discovery & Implementation  

---

## 1. Existing System Capabilities & Data Sources

WACRM already possesses substantial foundational data across multiple subsystems from Phases 1–11:

### 1.1 AI Telemetry & Smart Routing Data
- **`ai_usage_log`** (from Migration 033 & 062):
  - Captures `prompt_tokens`, `completion_tokens`, `total_tokens`, `cost_usd`, `latency_ms`, `provider`, `model`, `mode` (`auto_reply` | `draft` | `playground` | `comparison` | `agent_turn`), `agent_id`, `agent_version_id`, `execution_id`, `conversation_id`, `account_id`, `created_at`.
- **`ai_routing_decisions`** (from Migration 069):
  - Logs `selected_model_id`, `selected_provider`, `strategy`, `task_type`, `decision_reason`, `estimated_cost_usd`, `estimated_latency_ms`, `fallback_chain`, `fallback_triggered`, `execution_id`, `conversation_id`, `agent_id`, `account_id`, `created_at`.
- **`ai_budget_reservations`** (from Migration 070):
  - Tracks in-flight turn reservations, monthly budget caps, and reconciled actual costs vs. released reservations.
- **`ai_provider_health`** (from Migration 069 & 070):
  - Tracks `provider_key`, `status` (`healthy` | `degraded` | `unhealthy`), `consecutive_failures`, `total_failures`, `total_successes`, `last_failure_reason`, `avg_latency_ms`, `circuit_open_until`.

### 1.2 Conversation & Messaging Data
- **`conversations`** (from Migrations 001, 017, 029, 059, 065, 066, 067):
  - Stores `account_id`, `contact_id`, `status` (`open` | `pending` | `closed` | `resolved`), `channel` (`whatsapp` | `telegram` | `baileys`), `assigned_agent_id`, `ai_autoreply_disabled`, `first_reply_at`, `resolved_at`, `created_at`, `updated_at`.
- **`messages`** (from Migration 001, 067):
  - Stores `conversation_id`, `account_id`, `sender_type` (`contact` | `agent` | `system` | `bot`), `body`, `is_internal`, `delivery_status`, `created_at`.
- **`contact_timeline_events`** (from Migration 067):
  - Structured event ledger: `conversation_created`, `message_sent`, `message_received`, `handoff_requested`, `agent_assigned`, `ai_resumed`, `status_changed`, `note_added`, `deal_updated`.

### 1.3 Workflow Builder & Execution Engine
- **`flows` & `flow_runs`** (from Migrations 068):
  - Tracks `account_id`, `flow_id`, `contact_id`, `status` (`running` | `waiting` | `completed` | `failed` | `cancelled`), `step_count`, `last_node_key`, `wake_at`, `execution_log`, `execution_context`, `created_at`, `updated_at`.

### 1.4 System Health & Diagnostics
- **`src/lib/system/health.ts` & `/api/system/health`**:
  - Existing diagnostic probes for Database, WhatsApp Cloud API, AI Provider connectivity, and Node.js server uptime.

---

## 2. Missing Capabilities & Phase 12 Additions

To fulfill requirements **ANLY-01, ANLY-02, ANLY-03, ANLY-04** and broad operational monitoring:
1. **Unified Analytics Event Ledger & Fast Rollups**:
   - `analytics_events`: Standard event ingestion table for cross-channel telemetry (messages, AI, workflows, handoffs) with deduplication support.
   - `analytics_daily_metrics`: Fast aggregated daily rollups by account and channel to prevent expensive multi-table scans on dashboard load.
   - `analytics_budget_alerts`: Alert tracking for 50%, 80%, 90%, 100% monthly budget consumption.
2. **Comprehensive Analytics API Endpoints**:
   - `GET /api/analytics/overview`: Key KPI summary (conversations, messages, first response time, resolution time, AI vs. human handling, workflow runs, AI cost) for last 7/30/90 days or custom range.
   - `GET /api/analytics/conversations`: Time-series volume trends, status breakdown, incoming vs outgoing, channel distribution, and response time metrics.
   - `GET /api/analytics/ai-usage`: Granular token and financial cost accounting breakdown by provider, model, agent, and channel, plus Smart Routing task distributions and fallback frequencies.
   - `GET /api/analytics/workflows`: Run volume, success/failure rates, average execution duration, node-level bottlenecks.
   - `GET /api/analytics/channels`: Comparative channel delivery and activity (WhatsApp Cloud API, Telegram, Baileys).
   - `GET /api/analytics/agents`: Team performance, conversation assignment distribution, resolution times, workload.
   - `GET /api/analytics/traces`: Execution tracing waterfall displaying ReAct tool loops, latency breakdowns, and routing explanations.
   - `GET /api/analytics/health`: Unified operational health matrix (Database, Webhooks, AI Providers, Schedulers, Background Workers).
   - `GET /api/analytics/export`: Secure CSV export for conversation and AI metrics with filter preservation and no content leakage.
3. **Analytics Dashboard UI**:
   - Upgraded `/analytics` page with tabbed views:
     - **Overview & Conversations**: KPI summary cards, volume trend charts, response time distribution, channel breakdown.
     - **AI & Model Usage**: Model token consumption, cost trends, provider distribution, Smart Routing strategy audit.
     - **Workflows & Channels**: Workflow reliability and duration metrics, channel delivery statistics.
     - **Team & Agents**: Agent assignment workload and resolution performance.
     - **Execution Traces**: ReAct tool loop waterfall and latency diagnostics.
     - **System Health**: Operational status matrix with real-time indicators and timestamps.
     - **Export**: Filter-aware CSV generator with download triggers.

---

## 3. Architecture & Data Flow

```
[ Inbound Message / CAR Turn / Workflow Run ]
               │
               ▼
   [ Core Subsystem Execution ]
   (engine.ts, meta-api.ts, flows/engine.ts)
               │
               ├──────────────────────────────────────────┐
               ▼                                          ▼
   [ Subsystem Tables ]                      [ Centralized Event Ingest ]
   - ai_usage_log                             (analytics_events / logger)
   - ai_routing_decisions                                 │
   - contact_timeline_events                              ▼
   - flow_runs                               [ Daily Metric Aggregator ]
   - messages / conversations                (analytics_daily_metrics)
               │                                          │
               └──────────────────────┬───────────────────┘
                                      ▼
                        [ Analytics Domain APIs ]
                        (/api/analytics/*)
                                      │
                                      ▼
                     [ Analytics Dashboard Interface ]
                     (/analytics - Charts, KPIs, Traces, Alerts)
```

---

## 4. Security & Tenant Isolation Guarantees

1. **Strict Multi-Tenancy**: All analytics queries, rollups, and event writes strictly enforce `WHERE account_id = :accountId`.
2. **Role-Based Access Control**: Sensitive financial cost reporting, system health diagnostics, and CSV exports require `admin` or `owner` role.
3. **Zero PII & Content Leakage**: Analytics events and exports omit raw customer message bodies, prompts, and API keys.
4. **Non-Blocking Ingestion**: Analytics event writes are asynchronous and fire-and-forget; database partitions or logging errors never impede customer message processing or AI responses.

---

## 5. Specialist Agent Ownership & Wave Plan

- **Wave 1: Discovery & Architecture**: Orchestrator, Analytics Architect, DB & Security Engineers.
- **Wave 2: Core Infrastructure & Migrations**:
  - Migration `071_analytics_and_monitoring.sql`: `analytics_events`, `analytics_daily_metrics`, `analytics_budget_alerts`, rollups.
  - Event collection service: `src/lib/analytics/events.ts`.
  - Aggregator and rollups: `src/lib/analytics/aggregator.ts`.
- **Wave 3: Domain Analytics Engines**:
  - Conversation analytics engine: `src/lib/analytics/conversations.ts`.
  - AI & Model usage engine: `src/lib/analytics/ai.ts`.
  - Workflow analytics engine: `src/lib/analytics/workflows.ts`.
  - Channel analytics engine: `src/lib/analytics/channels.ts`.
  - Agent performance engine: `src/lib/analytics/agents.ts`.
  - Execution tracing engine: `src/lib/analytics/traces.ts`.
  - System monitoring engine: `src/lib/analytics/monitoring.ts`.
- **Wave 4: APIs & Dashboard UI**:
  - REST endpoints: `src/app/api/analytics/[section]/route.ts`.
  - CSV export endpoint: `src/app/api/analytics/export/route.ts`.
  - Frontend components & upgraded `/analytics` page: `src/components/analytics/*`.
- **Wave 5: Integration, QA & Hardening**:
  - Unit tests, failure-injection tests, RLS tests, full regression pass.
  - `tsc --noEmit`, `eslint`, `npm test`, `npm run build`.
- **Wave 6: Final Verification & Sign-Off**:
  - Deliver `12-FINAL-REPORT.md`, update `.planning/STATE.md`, `.planning/ROADMAP.md`.

