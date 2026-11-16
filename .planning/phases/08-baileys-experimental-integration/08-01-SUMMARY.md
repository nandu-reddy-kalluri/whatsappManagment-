# Phase 8 Plan 01: Baileys Worker Architecture, Session Persistence & QR Pairing Summary

**Status:** Completed & Fully Verified  
**Date:** 2026-11-10  
**Phase:** 08 — Baileys Experimental Integration  
**Plan:** 08-01  
**Requirements Covered:** BAIL-01, BAIL-02  

---

## 1. Deliverables Executed

### 1.1 Additive Local Migration 066 (`supabase/migrations/066_baileys_integration.sql`)
- Created `baileys_sessions` table with compound unique constraint `(account_id, session_name)`.
  - Encrypted auth credentials column (`auth_credentials`) for multi-device session keys.
  - Ephemeral QR pairing string (`qr_code`) and connection status (`disconnected`, `qr_ready`, `connecting`, `connected`, `error`).
  - Strict risk acknowledgment audit fields (`risk_acknowledged`, `risk_acknowledged_at`, `risk_acknowledged_by`).
- Created `baileys_inbound_idempotency` table:
  - Compound unique constraint `(account_id, message_id)`.
  - 4-state lifecycle (`PROCESSING`, `COMPLETED`, `FAILED_RETRYABLE`, `FAILED_FATAL`).
  - Monotonic fencing tokens and lease duration controls.
  - Atomic stored procedures: `claim_baileys_inbound_lease`, `complete_baileys_inbound_lease`, `renew_baileys_inbound_lease`, `fail_baileys_inbound_lease`.
- Schema extensions:
  - `contacts.baileys_jid` with unique index `(account_id, baileys_jid)`.
  - Updated `conversations_channel_check` constraint to allow `('whatsapp', 'telegram', 'baileys')`.
- Verified against `redeem-invitation-migration.test.ts`.

### 1.2 Baileys Storage & Socket Manager (`src/lib/baileys/`)
- `src/lib/baileys/types.ts`: Type contracts for connection lifecycle, auth states, QR codes, messages, and worker configuration.
- `src/lib/baileys/auth.ts`: Multi-device PostgreSQL session credential serializer with AES-256-GCM encryption (`encrypt` / `decrypt`).
- `src/lib/baileys/manager.ts`: Abstracted Baileys Socket Manager handling lifecycle, pairing state transitions, QR generation, connection retry exponential backoff, and graceful shutdown.
- `worker/baileys-worker.ts`: Dedicated Node.js background process entry point polling active sessions and managing long-lived sockets outside Next.js request handlers.

### 1.3 REST API Endpoints
- `src/app/api/baileys/session/route.ts`:
  - `GET`: Retrieves session status, live QR code, phone number, and risk state.
  - `POST`: Starts QR pairing. Enforces risk acknowledgment (`risk_acknowledged === true`).
  - `DELETE`: Clears credentials and disconnects session.
- `src/app/api/baileys/session/ack-risk/route.ts`:
  - `POST`: Records administrator risk acknowledgment with audit timestamp.

---

## 2. Verification & Test Evidence

- `src/lib/baileys/auth.test.ts`: 4 passed (AES-256-GCM load/save, session teardown, idempotency lease RPCs).
- `src/lib/baileys/manager.test.ts`: 5 passed (blocks on unacknowledged risk, QR pairing, credential save, outbound dispatch, disconnect handling).
- `src/app/api/baileys/session/route.test.ts`: 4 passed (GET status, POST risk-gated init, POST restart, DELETE logout).
- Total: 3 test files, 13 tests passed.

