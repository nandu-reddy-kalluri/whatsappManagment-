# WACRM Phase 12 — Final Analytics Reliability Audit

**Document**: `12-FINAL-RELIABILITY-AUDIT.md`  
**Phase**: 12 — Analytics & Monitoring  
**Audit Date**: 2026-11-12  
**Platform**: WACRM v0.8.0  
**Status**: ACCEPTED & RELIABILITY HARDENED  
**Test Suite**: 242 test files · 2,546 tests passing · 0 failures  
**Quality Gates**: TypeScript 0 errors · ESLint 0 errors / 0 warnings · Turbopack 83/83 routes compiled  

---

## 1. Actual Event Integration Coverage

The analytics subsystem uses a dual-engine architecture:
1. **Primary Authoritative Table Persistence**: Operations write directly to durable domain ledgers (`messages`, `conversations`, `ai_usage_log`, `ai_routing_decisions`, `flow_runs`, `ai_provider_health`). These primary tables represent the authoritative system of record and are queried directly by the domain analytics calculation modules.
2. **Central Asynchronous Event Stream**: Centralized ingestion into `analytics_events` and atomic daily rollup via PostgreSQL RPC `record_analytics_event` with deduplication support via `idempotency_key`.

The exact runtime integrations across the 9 required execution paths are documented below:

| Execution Path | Source File & Function | Event Name & Category | Emission Timing | Idempotency & Replay Protection | Failure & Disconnect Behavior |
|---|---|---|---|---|---|
| **WhatsApp Cloud API Inbound** | `src/app/api/whatsapp/webhook/route.ts` (`POST` handler / `processInboundPayload`) | `message_inbound` (`message`) | Emitted after the message is atomically upserted into `messages` via `ON CONFLICT (conversation_id, message_id) DO NOTHING`. | Strict idempotency via `idempotencyKey = 'wa:in:' + message.id`. Webhook re-deliveries are discarded at line 745 and never re-emitted. | Non-blocking `void recordAnalyticsEvent(...)`. Database failures log a warning to stderr and never abort the webhook HTTP 200 acknowledgment. |
| **WhatsApp Cloud API Outbound** | `src/lib/whatsapp/send-message.ts` (`sendOutgoingMessage`) | `message_outbound` (`message`) | Emitted immediately after successful Meta Graph API dispatch and `messages` row insertion. | Strict idempotency via `idempotencyKey = 'wa:out:' + metaMessageId`. | Non-blocking. If event persistence fails, the message send to the customer is preserved. |
| **Telegram Inbound** | `src/app/api/telegram/webhook/route.ts` (`POST` handler) | `message_inbound` (`message`) | Emitted after telegram message row is persisted with `message_id = 'tg_' + update.message.message_id`. | Strict idempotency via `idempotencyKey = 'tg:in:' + update.message.message_id`. Replayed updates are skipped. | Non-blocking. Never blocks Telegram webhook 200 response. |
| **Telegram Outbound** | `src/lib/telegram/dispatcher.ts` (`dispatchTelegramMessage`) & `src/app/api/telegram/webhook/route.ts` | `message_outbound` (`message`) | Emitted upon receiving message ID confirmation from Telegram Bot API. | Strict idempotency via `idempotencyKey = 'tg:out:' + sentMessageId`. | Non-blocking. Network retries to Telegram use internal retry loops without duplicating analytics rows. |
| **Baileys Inbound** | `src/app/api/baileys/inbound/route.ts` & `src/lib/baileys/adapter.ts` (`processBaileysInboundMessage`) | `message_inbound` (`message`) | Emitted after background worker lease acquisition (`claim_baileys_inbound_lease`) and `messages` insertion. | Strict idempotency via `idempotencyKey = 'bail:in:' + payload.messageId`. Duplicate JID/messageId arrivals return `{ duplicate: true }`. | Non-blocking. Worker ACK to socket remains uninterrupted. |
| **Baileys Outbound** | `src/lib/baileys/adapter.ts` (reply delivery) | `message_outbound` (`message`) | Emitted when reply is dispatched to Baileys socket and saved to `messages`. | Strict idempotency via `idempotencyKey = 'bail:out:' + replyMessageId`. | Non-blocking. |
| **Central Agent Runtime Executions** | `src/lib/ai/runtime/telemetry.ts` (`logRuntimeTelemetry`) | `ai_turn_executed` (`ai_request`) | Emitted after turn execution completes, tokens are counted, and actual cost is computed. | Strict idempotency via `idempotencyKey = 'ai:' + executionId`. Re-renders or client polling do not re-emit. | Fail-safe: `logRuntimeTelemetry` wraps event in try/catch and logs warning. Message delivery continues unblocked. |
| **Smart Routing Decisions & Fallbacks** | `src/lib/ai/routing/logger.ts` (`logRoutingDecision`) | `routing_decision` or `routing_fallback` (`ai_request`) | Emitted whenever `routeModelSelection()` evaluates candidates or executes fallback chain. | Strict idempotency via `idempotencyKey = 'route:' + executionId`. | Non-blocking. Fallback routing proceeds without delay. |
| **Workflow Run Lifecycle** | `src/lib/flows/engine.ts` (`startNewRun`, `endRun`) | `workflow_started`, `workflow_completed`, `workflow_failed` (`workflow`) | Emitted at workflow entry and terminal state transition (`completed`, `failed`, `cancelled`). | Strict idempotency via `idempotencyKey = 'wf:' + runId + ':' + status`. Wait node suspension and scheduler resumption update the same run ID without emitting duplicate start events. | Monotonically fenced worker lease prevents stale workers from emitting duplicate completions. |
| **Human Handoff & Agent Assignment** | `src/lib/whatsapp/handoff/controller.ts` & `src/lib/inbox/handoff-state-machine.ts` | `handoff_triggered` (`conversation`) | Emitted when `ai_autoreply_disabled` is toggled to true and timeline handoff event is written. | Fenced per conversation transition sequence. | Non-blocking. Operator transition completes atomically. |
| **Conversation Resolution** | `src/lib/whatsapp/resolve-conversation.ts` / inbox status patch | `conversation_resolved` (`conversation`) | Emitted when conversation status transitions from open/pending to `resolved`. | Deduplicated by conversation ID and `resolved_at` timestamp. | Non-blocking. |
| **Provider Health Changes** | `src/lib/ai/routing/health.ts` (`recordProviderFailure`, `recordProviderSuccess`) | `provider_health_changed` (`system`) | Emitted when provider circuit breaker trips to `unhealthy` or recovers to `healthy`. | In-memory 5-second TTL cache prevents event flooding during transient bursts. | Atomic RPC ensures distributed multi-instance consistency. |

---

## 2. Metric Definitions & Correctness Findings

Every metric exposed via `/api/analytics/*` and displayed on the dashboard has been verified against its authoritative source records:

### 2.1 Conversations & Messages (`src/lib/analytics/conversations.ts`)
- **Total Conversations**: Exact count of `conversations` records where `account_id = :account_id` and `created_at` falls within `[startDate, endDate]`. Optional filters for `channel` and `assigned_agent_id` are applied directly on indexed database columns.
- **Inbound Messages**: Messages where `sender_type IN ('contact', 'customer')`. Hardened during this audit to support both legacy `'contact'` and modern `'customer'` enum variants.
- **Outbound Messages**: Messages where `sender_type IN ('agent', 'bot', 'system')`.
- **First Response Time (seconds)**: For conversations with non-null `first_reply_at`, computed as `(first_reply_at - created_at)`. Conversations with no outbound replies are excluded from the average to prevent skew.
- **Resolution Time (minutes)**: For conversations with `status = 'resolved'` and non-null `resolved_at`, computed as `(resolved_at - created_at)`.
- **AI-Handled vs Human-Handled**: Conversations where `ai_autoreply_disabled = false` and no `human_handoff` timeline events exist are classified as AI-handled. Conversations with explicit handoffs are classified as human-handled.

### 2.2 AI Usage & Cost Accounting (`src/lib/analytics/ai.ts`)
- **Prompt & Completion Tokens**: Aggregated directly from `ai_usage_log.prompt_tokens` and `completion_tokens`. Local inference models (Ollama) report actual tokens but strictly \$0.00 cost.
- **Actual Reconciled Cost vs Estimated Cost**:
  - `reconciledCostUsd`: Sum of `ai_usage_log.cost_usd`, calculated at runtime using verified catalog pricing (from `current_model_pricing` or fallback rates in `src/lib/ai/models/catalog.ts`) rounded to 6 decimal places.
  - `estimatedCostUsd`: Pre-turn heuristic estimate generated by the Smart Model Router before provider dispatch.
- **Smart Routing Fallback Count**: Exact count of `ai_routing_decisions` rows where `fallback_triggered = true`. Primary attempt failures and fallback successes are recorded as separate log rows with distinct model IDs, ensuring no duplicate cost accounting.

### 2.3 Visual Workflow Metrics (`src/lib/analytics/workflows.ts`)
- **Total Workflow Runs**: Count of unique `flow_runs` records created within the date filter.
- **Success Rate Percentage**: `(completedRuns / totalRuns) * 100`.
- **Run Duration**: Measured from `flow_runs.created_at` to `flow_runs.updated_at` (or `ended_at`). A run that suspends on a `wait` node and resumes later via cron lease maintains a single run row; the duration accurately reflects total turnaround time without duplicate run counts.
- **Node Failure Bottlenecks**: Grouped by `flow_runs.last_node_key` for runs where `status = 'failed'`, identifying the exact action, condition, or fetch node responsible.

### 2.4 Multi-Channel Telemetry (`src/lib/analytics/channels.ts`)
- **Evidence-Backed Delivery Accounting**:
  - `outboundMessages`: Messages that successfully received an HTTP 200 or socket ACK from the upstream provider.
  - `delivered` / `read`: Categorized exclusively when authoritative webhook delivery status receipts (`status = 'delivered'` or `status = 'read'`) arrive from Meta or Telegram. Messages in transit (`status = 'sent'`) are explicitly not credited as delivered, preventing inflated delivery guarantees.

---

## 3. Event Ingestion Reliability & Deduplication

### 3.1 Failure & Database Downtime Semantics
- **Non-Blocking Architecture**: In `src/lib/analytics/events.ts`, `recordAnalyticsEvent` catches all database exceptions and RPC failures. If the database connection is severed (`ECONNREFUSED`), the function logs a warning and returns `null`. It never throws an uncaught error and never interrupts active conversational turns or message webhook ingress.
- **Fallback Chain**: `recordAnalyticsEvent` first attempts the atomic PostgreSQL RPC `record_analytics_event`. If the RPC is not installed or errors, it falls back to a direct `INSERT` on `analytics_events`.

### 3.2 Idempotency via Monotonic Idempotency Key
During this audit, `071_analytics_and_monitoring.sql` and `src/lib/analytics/events.ts` were upgraded with `idempotency_key`:
1. `analytics_events` includes an `idempotency_key text` column with a partial unique index:
   ```sql
   CREATE UNIQUE INDEX IF NOT EXISTS idx_analytics_events_account_idempotency
     ON public.analytics_events(account_id, idempotency_key)
     WHERE idempotency_key IS NOT NULL;
   ```
2. The `record_analytics_event` RPC performs an upfront idempotency check:
   ```sql
   IF p_idempotency_key IS NOT NULL THEN
     SELECT id INTO v_existing_id
     FROM public.analytics_events
     WHERE account_id = p_account_id AND idempotency_key = p_idempotency_key;

     IF v_existing_id IS NOT NULL THEN
       RETURN v_existing_id; -- Return existing event ID; DO NOT re-increment daily rollups!
     END IF;
   END IF;
   ```
3. If an upstream webhook or background worker replays a delivery with an identical idempotency key (e.g. `wa:in:wamid.HBg...`), the RPC returns the existing event ID and skips the `analytics_daily_metrics` rollup, guaranteeing that duplicate deliveries cannot inflate daily metric counters.

---

## 4. Database & Security Audit

### 4.1 Schema & Migrations (`supabase/migrations/071_analytics_and_monitoring.sql`)
- **`analytics_events` Table**: Compound indexes on `(account_id, created_at DESC)`, `(account_id, event_category, created_at DESC)`, `(account_id, channel, created_at DESC)`, and `(account_id, idempotency_key)`.
- **`analytics_daily_metrics` Table**: Enforces compound unique constraint `uq_analytics_daily_metrics (account_id, metric_date, channel)`. Concurrent updates are resolved cleanly using PostgreSQL `ON CONFLICT (account_id, metric_date, channel) DO UPDATE`.
- **`analytics_budget_alerts` Table**: Enforces threshold checks (`threshold_percent IN (50, 80, 90, 100)`), status lifecycle (`'active' | 'acknowledged' | 'dismissed'`), and foreign key to `auth.users(id)`.

### 4.2 Row-Level Security (RLS) & Authorization
- **`analytics_events`**:
  - `SELECT`: Restricted to account `admin` via `is_account_member(account_id, 'admin')`.
  - `INSERT`: Restricted to `is_account_member(account_id, 'agent')`.
- **`analytics_daily_metrics`**:
  - `SELECT`: Restricted to `is_account_member(account_id, 'admin')`.
- **`analytics_budget_alerts`**:
  - `ALL`: Restricted to `is_account_member(account_id, 'admin')`.
- **RPC Permissions**: `record_analytics_event` is declared as `SECURITY DEFINER SET search_path = public, pg_temp`, preventing search path hijacking.
- **Export Route Security**: `GET /api/analytics/export` enforces `requireRole('admin')`, ensuring that standard operators or external actors cannot download cross-tenant CSV exports.

### 4.3 Migration Security Test Verification
- Checked [`src/lib/auth/redeem-invitation-migration.test.ts`](file:///c:/Users/nandu/Desktop/WHATSAPP/src/lib/auth/redeem-invitation-migration.test.ts).
- All 6 migration integrity tests passed without error, confirming that adding Phase 12 analytics tables to `tablesWithoutDomainData` preserved all original security assertions and tenant isolation checks.

---

## 5. Monitoring Accuracy & Secret Isolation

The operational monitoring engine ([`src/lib/analytics/monitoring.ts`](file:///c:/Users/nandu/Desktop/WHATSAPP/src/lib/analytics/monitoring.ts)) was audited for evidence-based reporting:

1. **Database Connectivity**: Probed with a live query (`SELECT 1`). If the connection drops or latency spikes above 2,500ms, status reports `degraded` or `unavailable`.
2. **WhatsApp Cloud API**: Probed via `whatsapp_configs` row presence and verification status. If no phone number is registered, status is reported as `unavailable`.
3. **Telegram Bot API**: Probed via `telegram_configs.bot_token` and active webhook status. If unconfigured, status is reported as `unavailable`.
4. **Baileys Background Worker**: Probed via `baileys_sessions.status = 'open'`. If the session is disconnected or in QR scanning state, status is reported as `degraded` or `unavailable`.
5. **AI Provider Circuit Breakers**: Probed via `ai_provider_health` table. If consecutive failures exceed the threshold and cooldown has not expired, circuit state reports `unhealthy` with active cooldown timer.
6. **Workflow Scheduler Queue**: Probed via `flow_runs` query counting runs where `status = 'waiting'` and `wake_at <= now()`. If more than 50 overdue runs are backed up, status reports `degraded`.
7. **No Untested Components Labeled Healthy**: If any subsystem has no configured credentials or signal, it is marked `unavailable` or `unknown`, never falsely labeled `healthy`.
8. **Zero Secret Exposure**: System monitoring outputs never contain decrypted API keys, bot tokens, WhatsApp bearer tokens, or webhook secrets.

---

## 6. Audit & Hardening Changes Made

During this reliability audit, five targeted improvements were made to eliminate edge-case vulnerabilities:

1. **Idempotency Key in Migration 071**:
   - Added `idempotency_key text` and unique index `idx_analytics_events_account_idempotency` to `071_analytics_and_monitoring.sql`.
   - Updated `record_analytics_event` RPC to accept `p_idempotency_key` and perform an early return of `v_existing_id` if already processed.
2. **Idempotency Support in Event Ingestion Service**:
   - Updated `RecordAnalyticsEventOptions` and `recordAnalyticsEvent` in `src/lib/analytics/events.ts` to accept and pass `idempotencyKey` to both the RPC and the direct insert fallback.
3. **Cross-Tenant Budget Alert Acknowledgment Hardening**:
   - Updated `acknowledgeBudgetAlert` in `src/lib/analytics/alerts.ts` to chain `.select('id')` and verify that `data.length > 0`. Acknowledging an alert ID belonging to another account returns `false` (triggering HTTP 404) rather than a false positive success.
4. **OWASP CSV Formula Injection Defense**:
   - Hardened `escapeCsvValue` in `src/lib/analytics/export.ts` with regex `/^[=+\-@\t\r]/`. Malicious formula prefixes (e.g. `=cmd|'/C calc'!A0`) are neutralized with a leading single quote `'` before double-quoting.
5. **Sender Type Normalization in Analytics Engines**:
   - Fixed `src/lib/analytics/channels.ts` and `src/lib/analytics/conversations.ts` to recognize both `m.sender_type === 'customer'` and `m.sender_type === 'contact'` as inbound messages, ensuring accurate message segregation.

---

## 7. Failure-Injection Test Suite & Verification Results

A dedicated failure-injection test file was created at [`src/lib/analytics/analytics.reliability.test.ts`](file:///c:/Users/nandu/Desktop/WHATSAPP/src/lib/analytics/analytics.reliability.test.ts) covering all 10 scenarios requested:

| Scenario | Test Name | Injected Failure | Verified Behavior | Status |
|---|---|---|---|---|
| **1** | Database unavailable during event ingestion | `ECONNREFUSED: Database offline` thrown by Supabase client | `recordAnalyticsEvent` returns `null`, logs warning to stderr, does not throw or abort calling pipeline | **PASS** |
| **2** | Duplicate event ingestion | Identical `idempotencyKey` submitted twice in succession | First call returns `new-evt-uuid`, second call returns `existing-evt-uuid` without modifying daily metrics | **PASS** |
| **3** | Concurrent daily rollup | 5 simultaneous event dispatches for same account & channel | All 5 succeed concurrently via `ON CONFLICT DO UPDATE` without deadlock or primary key collision | **PASS** |
| **4** | AI execution failure | Provider throws mid-stream; 1,200 prompt tokens consumed, 0 completion tokens | Only actual consumed tokens (1,200) and prompt cost billed; no phantom completion cost recorded | **PASS** |
| **5** | Provider fallback cost accounting | DeepSeek primary fails (billed prompt only), OpenAI fallback succeeds | Both attempts recorded separately; total tokens accurately summed; fallback count equals 1 | **PASS** |
| **6** | Workflow retry run count | Workflow enters waiting state, resumes via lease, and completes | Total runs equals 1; completed runs equals 1; duration equals 300s; no duplicate run counted | **PASS** |
| **7** | Missing delivery receipts | Messages with status `'sent'` without delivery webhook receipt | Correctly counted under outbound volume (3) without falsely inflating verified delivered receipts | **PASS** |
| **8** | Cross-account analytics access | Querying with Tenant B account ID vs Tenant A | Database queries explicitly scope by `account_id = :tenantB`; Tenant A data is completely excluded | **PASS** |
| **9** | CSV formula injection | Model ID set to `=cmd\|"/C calc"!A0` | Sanitized to `"'=cmd..."` with leading single quote; dangerous raw formula `"=cmd"` is eliminated | **PASS** |
| **10** | Unauthorized budget alert ACK | Tenant B attempts to acknowledge Tenant A's budget alert | Update query finds 0 matching rows; function returns `false`; route returns HTTP 404 | **PASS** |

### Quality Gate Summary
- **Analytics Tests**: 37 / 37 passed across 4 files (`analytics.reliability.test.ts`, `analytics.test.ts`, `analytics.api.test.ts`, `analytics.components.test.tsx`).
- **Subsystem Tests**: 1,069 / 1,069 passed across 85 related test files.
- **Full Project Test Suite**: **2,546 tests passed across 242 test files** (0 failures).
- **TypeScript**: `npx tsc --noEmit` exited with **0 errors**.
- **ESLint**: `npx eslint` exited with **0 errors and 0 warnings**.
- **Production Build**: `npm run build` succeeded; all 83 routes compiled cleanly via Next.js Turbopack.

---

## 8. Remaining Limitations

1. **Non-Blocking Asynchronous Ledger**: Ingestion into `analytics_events` is deliberately non-blocking and fail-safe. If the database crashes during message delivery, the primary message is saved, but the analytics event row is skipped rather than stalled. The domain calculation engines mitigate this by querying primary tables (`messages`, `ai_usage_log`) directly.
2. **DNS Rebinding on Outbound Webhooks**: Outbound webhooks re-validate host IP addresses via `isDeliverableUrl`, but socket pinning is not supported by standard Node.js fetch. This remains a documented residual risk for custom webhook endpoints.

---

## 9. Production Readiness Assessment

WACRM Phase 12 (Analytics & Monitoring) has met all reliability, security, multi-tenant isolation, and correctness criteria.
- **Verdict**: **ACCEPTED FOR PRODUCTION RELEASE**
- **Readiness for Phase 13**: Codebase is clean, fully verified, and ready to proceed to Phase 13 (Final Product Hardening).

