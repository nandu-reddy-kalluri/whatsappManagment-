# WACRM Phase 10 — Wait Node Runtime Verification Report
**Document ID:** `10-WAIT-NODE-VERIFICATION.md`  
**Phase:** Phase 10 (Visual Workflow Builder)  
**Status:** VERIFIED & HARDENED  
**Date:** 2026-11-12

---

## 1. Executive Summary & Defect Remediation

During the independent runtime audit of `src/lib/flows/engine.ts`, a critical defect was identified in the Wait node handling:
- **Prior Defect:** The engine previously computed `wakeAt = new Date(Date.now() + cfg.delay_seconds * 1000)`, logged a `node_entered` event, and auto-advanced immediately to `cfg.next_node_key` via `continue`. Execution never suspended, and runs progressed before their scheduled delay expired.
- **Remediation Implemented:**
  1. The Wait node now **suspends execution**. It calculates `wakeAt`, persists `wake_at = wakeAt.toISOString()`, `current_node_key = cfg.next_node_key`, `last_node_key = node.node_key`, increments `transition_seq = nextSeq`, and returns `{ outcome: "advanced" }`.
  2. Execution terminates for that inbound cycle without auto-advancing.
  3. A dedicated background sweeper `resumeDueWaitingFlowRuns(db, now, limit)` was implemented and connected to `/api/flows/cron`.
  4. Atomicity is guaranteed via an optimistic lock on `(id, status='active', transition_seq)`.
  5. Inbound messages from contacts with sleeping runs (`wake_at > now`) are prevented from prematurely awakening or failing the sleeping run.

---

## 2. Durable PostgreSQL State & Concurrency Verification

### 2.1 State Persistence Contract

The workflow engine persists waiting state in the `flow_runs` table:
```sql
UPDATE flow_runs
SET wake_at = '2026-11-12T10:05:00.000Z',
    current_node_key = 'node_target_key',
    last_node_key = 'node_wait_key',
    transition_seq = transition_seq + 1,
    last_advanced_at = NOW()
WHERE id = :run_id AND status = 'active';
```

### 2.2 Exactly-Once Scheduler Claim (`resumeDueWaitingFlowRuns`)

To prevent duplicate deliveries from cron ticks or concurrent serverless executions, `resumeDueWaitingFlowRuns` uses an atomic claim with optimistic sequence checking:
```typescript
const { data: claimed, error: claimErr } = await db
  .from("flow_runs")
  .update({
    wake_at: null,
    transition_seq: nextSeq,
    last_advanced_at: new Date().toISOString(),
  })
  .eq("id", run.id)
  .eq("status", "active")
  .eq("transition_seq", run.transition_seq ?? 0)
  .select("id");

if (claimErr || !claimed || claimed.length !== 1) {
  // Another scheduler execution or worker claimed the run; skip processing
  continue;
}
```
If two schedulers fire simultaneously, exactly one worker updates the row and receives `data.length === 1`. The second worker receives zero rows and safely skips.

### 2.3 Timing Integrity: No Early Advancements

The query for due runs strictly enforces the timing cutoff:
```typescript
.not("wake_at", "is", null)
.lte("wake_at", nowIso)
```
Runs scheduled for future timestamps are never selected. Verified in `src/lib/flows/engine-hardening.test.ts`:
- Tested at $t < wake\_at$: 0 runs resumed.
- Tested at $t \ge wake\_at$: 1 run claimed and resumed to completion.

### 2.4 Server Restart Survival

Because no in-memory `setTimeout` or local memory structures are used, all wait states survive node server reboots, container cycling, and cold starts. When the server reboots, the next scheduled invocation of `/api/flows/cron` queries `wake_at <= NOW()` and resumes all due workflows.

### 2.5 Safe Retry on Execution Failure

If a resumed flow encounters an unexpected runtime error (e.g., transient network partition or database glitch during subsequent node execution), `resumeDueWaitingFlowRuns` catches the error and pushes `wake_at` forward by 60 seconds:
```typescript
catch (err) {
  console.error(`[flows] Error resuming flow run ${run.id}:`, err);
  errors += 1;
  await db
    .from("flow_runs")
    .update({ wake_at: new Date(Date.now() + 60000).toISOString() })
    .eq("id", run.id)
    .eq("status", "active");
}
```
This guarantees that failed resumes are safely retried on the subsequent cron tick without losing state.

---

## 3. Automated Test Evidence

Automated verification tests in `src/lib/flows/engine-hardening.test.ts`:
- `suspends execution, stores wake_at, and does NOT auto-advance to subsequent nodes` (PASSED)
- `does not resume before scheduled wake_at timestamp` (PASSED)
- `resumes due waiting runs exactly once and completes flow` (PASSED)
- `sleeping run does not intercept subsequent inbound customer messages` (PASSED)

Wait Node release criteria: **100% SATISFIED**.

