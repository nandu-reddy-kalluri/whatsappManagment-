# Plan 06-02 Summary: Persistent Deduplication, Debouncing & 24-Hour Service Window Policy

**Phase:** Phase 6 — Official WhatsApp Integration  
**Plan:** 06-02 — Persistent Deduplication, Debouncing & 24-Hour Policy  
**Requirements Addressed:** `WABA-02`, `WABA-03`  
**Status:** Completed & Verified  
**Date:** 2026-11-10  

---

## 1. Executive Summary

Plan 06-02 delivers enterprise-grade concurrency control, deduplication, sliding-window message debouncing, and strict pre-flight customer service window enforcement for WhatsApp Cloud API.

### Key Capabilities Delivered:
1. **Persistent Inbound Idempotency & Concurrency Control (Migration 064):**
   - Authoritative PostgreSQL table `whatsapp_inbound_idempotency` with compound unique constraint `(account_id, wamid)`.
   - Four-state lifecycle (`PROCESSING`, `COMPLETED`, `FAILED_RETRYABLE`, `FAILED_FATAL`).
   - Atomic stored procedures (`claim_whatsapp_inbound_lease`, `complete_whatsapp_inbound_lease`, `fail_whatsapp_inbound_lease`, `renew_whatsapp_inbound_lease`).
   - Monotonic fencing tokens preventing split-brain writes from delayed workers.
   - 60-second crash-recovery timeout with lease renewal heartbeats.
2. **Sliding-Window Inbound Debouncing:**
   - Burst message aggregator (`combineDebouncedMessages`) combining rapid successive messages from customers into a single coherent prompt turn with ordered concatenation.
   - Sliding-window timer class (`InboundMessageDebouncer`) with configurable quiet period (default 3,500ms), ceiling cap (8,000ms), and max queue size (10 items) preventing message starvation and memory exhaustion.
3. **Pre-Flight 24-Hour Customer Care Window Enforcement & Template Fallback:**
   - Millisecond-precise evaluation of customer service window (`evaluateCustomerServiceWindow`).
   - Enforcement guard (`assertCanDispatchOutbound`) integrated directly into the outbound dispatcher (`dispatchWhatsAppOutbound`).
   - Database verification of approved Meta templates (`verifyApprovedTemplate`) strictly requiring `status = 'APPROVED'` and tenant/language alignment.

---

## 2. File Artifacts Created & Modified

| File | Purpose |
|------|---------|
| `supabase/migrations/064_whatsapp_inbound_idempotency.sql` | Additive local migration for persistent inbound idempotency and atomic claim RPCs |
| `src/lib/whatsapp/policy/types.ts` | Type contracts for idempotency claims, debouncing, service windows, and verified templates |
| `src/lib/whatsapp/policy/idempotency.ts` | Core idempotency service with atomic claiming, lease renewal, and fencing token assertions |
| `src/lib/whatsapp/policy/idempotency.test.ts` | Comprehensive unit tests for lease claims, recovery, and completion |
| `src/lib/whatsapp/policy/debouncer.ts` | Sliding-window burst message debouncer with queue ceiling protection |
| `src/lib/whatsapp/policy/debouncer.test.ts` | Unit tests for chronological ordering, sliding timers, and ceiling flushes |
| `src/lib/whatsapp/policy/service-window.ts` | 24-hour service window evaluation, pre-flight assertion, and template verification |
| `src/lib/whatsapp/policy/service-window.test.ts` | Unit tests for timestamp parsing, window boundaries, and approved template filtering |
| `src/lib/whatsapp/policy/policy.qa.test.ts` | Independent QA suite verifying concurrent worker races, crash recovery, and boundary limits |
| `src/lib/whatsapp/policy/policy.security.test.ts` | Independent Security suite verifying tenant isolation, template spoofing defense, and DoS mitigation |
| `src/lib/whatsapp/cloud/types.ts` | Added `lastInboundMessageAt` and `isTemplate` flags to outbound options |
| `src/lib/whatsapp/cloud/dispatcher.ts` | Pre-flight 24-hour window assertion integrated prior to Meta API transmission |
| `src/lib/whatsapp/cloud/dispatcher.test.ts` | Verified 24-hour window enforcement and approved template bypass behavior |

---

## 3. Verification & Quality Gates

- **Policy Unit Tests:** 34/34 passed (`idempotency.test.ts`, `debouncer.test.ts`, `service-window.test.ts`, `policy.qa.test.ts`, `policy.security.test.ts`).
- **Cloud Dispatcher Tests:** 52/52 passed (`adapter`, `dispatcher`, `e2e`, `adapter.security`).
- **Combined WhatsApp Suite:** 86/86 passed.
- **TypeScript Typecheck:** `tsc --noEmit` passed with 0 errors.
- **ESLint:** 0 errors, 0 warnings across all policy files.

