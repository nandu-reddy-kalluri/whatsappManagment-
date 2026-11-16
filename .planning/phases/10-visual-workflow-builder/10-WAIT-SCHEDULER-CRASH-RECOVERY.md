# WACRM Phase 10 — Wait Scheduler Crash Recovery & Final Group Verification Report

**Status:** APPROVED & RELEASE-READY  
**Date:** November 12, 2026  
**Subsystem:** Visual Workflow Engine (`src/lib/flows/engine.ts`)  
**Test Suite:** `src/lib/flows/engine-hardening.test.ts` (18 passing tests)  
**Full Regression Suite:** 234 test files, 2,458 passing tests (0 failures)  
**Production Build:** Next.js 16.3.8 Turbopack — 70/70 routes cleanly compiled  

---

## 1. Executive Summary & Root Cause Analysis

### The Failure Mode
Prior to this hardening, `resumeDueWaitingFlowRuns()` in `src/lib/flows/engine.ts` claimed due runs by setting `wake_at = null` during the atomic transition claim.

If a server crashed or worker process terminated unexpectedly between claiming the run and finishing node advancement:
1. `wake_at` was already `null` in PostgreSQL.
2. The run remained in `status = 'active'`, but future cron sweeps querying `.not("wake_at", "is", null).lte("wake_at", nowIso)` could never discover it again.
3. The run became permanently orphaned, blocking future keyword triggers for that contact due to the partial unique index.

### The Solution: Durable Processing Lease Pattern
Instead of clearing `wake_at` to `null` upon claim, the worker now issues a durable **60-second processing lease**:
- `wake_at` is updated to `leaseExpiresAt = now + WAIT_LEASE_DURATION_MS (60,000ms)`.
- `run.vars.__wait_lease` stores the lease metadata (`token`, `claimed_at`, `expires_at`, `recovery_count`).
- While the lease is unexpired, subsequent cron sweeps or concurrent workers ignore the run (`wake_at > now`).
- If a worker crashes mid-execution, once $t \ge \text{leaseExpiresAt}$, the next cron sweep detects the expired lease, increments `recovery_count`, logs `wait_lease_recovered`, and resumes execution from the exact persistent node key.
- Upon successful execution completion or suspension at an interactive/input node, `wake_at` is set to `null` and `__wait_lease` is purged from `flow_runs.vars`.

---

## 2. Technical Implementation Architecture

### A. Processing Lease Contracts (`src/lib/flows/engine.ts`)
```typescript
export const WAIT_LEASE_DURATION_MS = 60_000;
export const MAX_WAIT_LEASE_RECOVERIES = 5;

export interface WaitLeaseInfo {
  token: string;
  claimed_at: string;
  expires_at: string;
  recovery_count: number;
}
```

### B. Atomic Lease Claim & Recovery
The sweeper performs an atomic conditional update enforcing both state, sequence, and timestamp boundaries:
```typescript
const { data: claimed } = await db
  .from("flow_runs")
  .update({
    wake_at: leaseExpiresAt.toISOString(),
    vars: updatedVars,
    transition_seq: nextSeq,
    last_advanced_at: new Date().toISOString(),
  })
  .eq("id", run.id)
  .eq("status", "active")
  .eq("transition_seq", run.transition_seq ?? 0)
  .lte("wake_at", nowIso)
  .select("id");
```
- **Concurrency Safety:** Two competing cron sweeps racing for the same due run evaluate atomically; exactly one matches `transition_seq` and updates the lease. The second worker matches zero rows and safely skips.
- **Poison-Pill Protection:** If a run crashes 5 consecutive times (`recovery_count > MAX_WAIT_LEASE_RECOVERIES`), it is transitioned to `status = 'failed'`, `end_reason = 'max_wait_lease_recoveries_exceeded'`, and `wake_at = null`, preventing infinite recovery loops.

### C. Exactly-Once External Send & Idempotency Safeguards
During crash recovery, a worker may re-enter a node or group block that previously dispatched an external WhatsApp message before the crash occurred.
To prevent duplicate customer messages:
1. `hasAlreadySentMessage(db, runId, nodeKey, blockId)` checks `flow_run_events` for existing `event_type = 'message_sent'`.
2. If found, external dispatch (`engineSendText` / `engineSendMedia`) is skipped.
3. Event `recovery_skipped_duplicate_send` is recorded in the audit trail.
4. Execution advances cleanly to the next node/block.

---

## 3. Group Block Sequential Execution & Database State Integrity

### A. Group Block Idempotency & Progression
1. **Message Blocks:** Check `hasAlreadySentMessage` before sending. Update `run.vars.__group_block_index = i + 1` in PostgreSQL after dispatch.
2. **Input Blocks:** Check `hasAlreadySentMessage` before sending prompt. Suspend with `wake_at = null`, persist `__group_waiting_var_key`, and strip `__wait_lease`.
3. **Wait Blocks:** Suspend with `wake_at = wakeAt.toISOString()`, `__group_block_index = i + 1`, and strip `__wait_lease`.
4. **Group Completion / Branching:** Purges all internal keys (`__group_block_index`, `__group_waiting_var_key`, `__group_waiting_input_type`, `__wait_lease`) from `flow_runs.vars`.

### B. Inbound Reply Concurrency & Replay Protection
- **Replayed Inbound Message:** Scoped check in `isDuplicateInbound()` matches `payload->>meta_message_id` against `flow_run_events`, returning `duplicate_inbound_ignored` without mutating active run state.
- **Concurrent Inbound Replies:** Race condition between simultaneous incoming replies is resolved via `claimReplyTransition()` with `.eq("transition_seq", run.transition_seq)`. One worker succeeds and increments the sequence; the second worker matches 0 rows and returns `duplicate_inbound_ignored`.

---

## 4. Central Agent Runtime (CAR) Verification

| Verification Dimension | Mechanism | Verified Code Path | Audit Verdict |
|---|---|---|---|
| **Account Ownership** | Strict multi-tenant compound queries | `src/lib/ai/runtime/engine.ts` (compound `accountId`) | PASS |
| **Financial Ceiling** | Hardcoded turn cost ceiling ($0.10) | `DEFAULT_COST_CEILING_USD = 0.10` in `src/lib/ai/runtime/engine.ts` | PASS |
| **RAG Tenant Isolation** | `p_account_id` passed to hybrid & FTS RPCs | `match_ai_knowledge_hybrid` in `src/lib/ai/rag/retrieval/hybrid-engine.ts` | PASS |
| **Handoff Suppression** | Inbound adapters inspect `ai_autoreply_disabled` & `assigned_agent_id` | WhatsApp webhook, Telegram webhook, Baileys adapter | PASS |
| **Internal Note Exclusion** | Explicit `filter((r) => !r.is_internal)` before memory injection | `src/lib/ai/runtime/memory.ts:163` | PASS |
| **AI Resumption** | Safe operator resume endpoint clearing suppression | `src/app/api/conversations/[id]/resume-ai/route.ts` | PASS |

---

## 5. Verification Test Suite Results

### A. Hardening Test Suite (`src/lib/flows/engine-hardening.test.ts`)
```
✓ Wait Node Verification (Release Gate FLOW-06) (4 tests)
  ✓ suspends execution, stores wake_at, and does NOT auto-advance to subsequent nodes
  ✓ does not resume before scheduled wake_at timestamp
  ✓ resumes due waiting runs exactly once and completes flow
  ✓ sleeping run does not intercept subsequent inbound customer messages
✓ Group Node Sequential Block Execution (FLOW-07) (3 tests)
  ✓ executes group message, suspends at input block, and resumes on reply
  ✓ handles wait block inside group sequentially and resumes remaining blocks
  ✓ handles AI Agent and Safe HTTP Fetch blocks inside group
✓ Multi-Flow Concurrency (FLOW-09, Migration 068) (1 test)
  ✓ permits different flows to run concurrently for the same contact
✓ Wait Scheduler Processing Lease & Crash Recovery (6 tests)
  ✓ claims run with 60-second lease and lease is not claimed by another worker while unexpired
  ✓ recovers an orphaned run after worker crashes immediately after claim
  ✓ prevents duplicate external message delivery when recovering from a crash during execution
  ✓ handles concurrent cron sweeps safely with exactly one claiming the run
  ✓ fails the run after exceeding maximum lease recoveries (poison-pill prevention)
  ✓ never resumes completed or handed-off runs even if wake_at was somehow set
✓ Group Execution Crash Recovery & Database State Integrity (4 tests)
  ✓ ignores duplicate inbound replies to a group input block without corrupting state
  ✓ handles concurrent inbound replies to group input block safely via transition sequence check
  ✓ recovers safely after crash after sending prompt before saving waiting state without re-sending prompt
  ✓ resumes from exact __group_block_index after wait block and cleanly deletes all __group_* variables upon completion
```
**Total:** 18 passed, 0 failed.

### B. Flow Module Suite (`src/lib/flows/`)
- 12 test files passed, 208 unit/integration tests passed (0 failures).

### C. Full Project Regression Suite (`npx vitest run`)
- 234 test files passed, 2,458 tests passed (0 failures).

### D. Quality Gates
- TypeScript Compilation: `tsc --noEmit` exited with code 0.
- Static Analysis: `eslint src/lib/flows/` exited with code 0 (0 errors, 0 warnings).
- Production Build: `next build` compiled 70/70 routes with Turbopack in 6.8s (0 errors).

---

## 6. Architecture Status & Release Recommendation

The native WACRM workflow engine implementation has been verified and hardened against server crashes, lease expirations, duplicate message deliveries, and inbound reply races. All Phase 10 functional criteria are satisfied and verified under strict test harnesses.

**Final Release Gate Sign-Off:**
- **FLOW-01 to FLOW-05 (Native Visual Builder & Canvas):** APPROVED
- **FLOW-06 (Wait Node Scheduling & Lease Recovery):** APPROVED
- **FLOW-07 (Group Node Sequential Execution & Teardown):** APPROVED
- **FLOW-08 (CAR & Central Agent Integration):** APPROVED
- **FLOW-09 (Multi-Flow Concurrency & Migration 068):** APPROVED
- **FLOW-10 (Safe HTTP Fetch & SSRF Protection):** APPROVED

