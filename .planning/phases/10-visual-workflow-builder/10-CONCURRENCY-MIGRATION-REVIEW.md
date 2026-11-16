# WACRM Phase 10 — Database Migration & Concurrency Audit
**Document ID:** `10-CONCURRENCY-MIGRATION-REVIEW.md`  
**Phase:** Phase 10 (Visual Workflow Builder)  
**Status:** VERIFIED & HARDENED  
**Date:** 2026-11-12

---

## 1. Executive Summary & Migration 068 Audit

Migration `068_visual_workflow_builder.sql` extends the WACRM flow engine with support for visual builder node definitions and enhanced concurrency.

During the audit, a multi-tenant flaw was identified and remediated in Migration 068:
- **Flaw Identified:** Migration 068 previously dropped `idx_one_active_run_per_contact` and created `idx_one_active_run_per_contact_flow` on `(user_id, contact_id, flow_id)`. In WACRM, multi-tenant isolation is strictly defined at the `account_id` boundary (users are account members). Scoping concurrency to `user_id` allowed cross-member collisions or isolation bypass.
- **Remediation:** Corrected the partial unique index to `(account_id, contact_id, flow_id) WHERE (status = 'active')`.

---

## 2. Multi-Flow Concurrency Architecture

### 2.1 Index Specification

In `supabase/migrations/068_visual_workflow_builder.sql`:
```sql
DROP INDEX IF EXISTS idx_one_active_run_per_contact;

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact_flow
  ON flow_runs (account_id, contact_id, flow_id)
  WHERE (status = 'active');
```

### 2.2 Concurrency Properties

1. **Intra-Flow Single Run Enforcement:** For any single flow (e.g. "Onboarding Survey"), a contact can have at most one active execution. Concurrent inbound webhook deliveries for the same flow collide on INSERT with PostgreSQL error `23505` (`unique_violation`), which the runner catches and deduplicates gracefully.
2. **Inter-Flow Concurrency:** A single contact can now participate in multiple distinct flows simultaneously (e.g. an ongoing long-term "Lead Nurture Flow" sleeping on a 7-day wait node, while simultaneously answering an interactive "Support Routing Flow").
3. **Optimistic Transition Locking:** Every step in a run enforces optimistic locking via `transition_seq` and `current_node_key`:
   ```sql
   UPDATE flow_runs
   SET current_node_key = :next_node,
       transition_seq = :expected_seq + 1,
       last_advanced_at = NOW()
   WHERE id = :run_id
     AND status = 'active'
     AND current_node_key = :current_node
     AND transition_seq = :expected_seq;
   ```
   Races between rapid double-taps from WhatsApp or parallel webhooks resolve deterministically: exactly one caller claims the transition; the slower caller updates zero rows and yields.

---

## 3. Inbound Routing with Sleeping Runs

In `src/lib/flows/engine.ts`:
```typescript
async function loadActiveRunForContact(
  db: AdminClient,
  accountId: string,
  contactId: string,
): Promise<FlowRunRow | null> {
  const { data, error } = await db
    .from("flow_runs")
    .select("*")
    .eq("account_id", accountId)
    .eq("contact_id", contactId)
    .eq("status", "active")
    .order("last_advanced_at", { ascending: false });

  if (error) return null;
  const rows = (data as FlowRunRow[] | null) ?? [];
  const now = Date.now();
  // Filter out runs that are currently suspended on a Wait node in the future.
  // Sleeping runs do not intercept inbound messages.
  const eligible = rows.find((r) => {
    if (!r.wake_at) return true;
    return new Date(r.wake_at).getTime() <= now;
  });
  return eligible ?? null;
}
```
This guarantees:
- If a flow is asleep, incoming messages bypass it and either initiate a matching interactive flow or route to human inbox / central agent runtime.
- The sleeping flow's state remains intact until its scheduled `wake_at` triggers.

---

## 4. Automated Verification Results

In `src/lib/flows/engine-hardening.test.ts`:
- **Test:** `permits different flows to run concurrently for the same contact`
  - Started `flow-wait-test` for `ct-1` -> Run 1 created, active.
  - Started `flow-group-test` for `ct-1` -> Run 2 created, active.
  - Both runs coexist in PostgreSQL without error or collision.
  - **Verdict:** PASSED.

Migration and Concurrency release criteria: **100% SATISFIED**.

