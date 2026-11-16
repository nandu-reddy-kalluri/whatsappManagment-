# Phase 8 Architecture: Baileys Experimental Integration

## 1. System Overview & ADR-05 Compliance

Per ADR-05, Baileys is an optional, experimental WhatsApp Web client that maintains a long-lived WebSocket connection to WhatsApp's multi-device servers.
Because Next.js App Router route handlers run in serverless or short-lived request contexts, persistent WebSocket connections cannot run inside Next.js request handlers.

### 1.1 Architecture Topology
```
+-------------------------------------------------------------------------------+
| Next.js App Router (Serverless / Request-Scoped)                              |
|                                                                               |
|  [ Settings UI / Risk Modal ]                                                |
|         |                                                                     |
|  POST /api/baileys/session/ack-risk  <-- Explicit Risk Gating (BAIL-04)        |
|  POST /api/baileys/session           <-- Trigger Pairing / QR Init           |
|  GET  /api/baileys/session           <-- Poll / Stream QR & Status           |
|         |                                                                     |
|  POST /api/baileys/inbound           <-- Internal Worker Ingress Webhook      |
|         |                                                                     |
|  [ Central Agent Runtime ]                                                    |
+---------|---------------------------------------------------------------------+
          | (reads/writes encrypted session & idempotency)
          v
+-------------------------------------------------------------------------------+
| Supabase PostgreSQL Database (State & Persistence)                            |
|                                                                               |
|  - baileys_sessions (account_id, encrypted auth_credentials, qr, status)      |
|  - baileys_inbound_idempotency (account_id, message_id, status, fencing_token)|
|  - contacts (baileys_jid, phone, name)                                        |
|  - conversations (channel = 'baileys')                                        |
|  - messages (sender_type, content, status)                                    |
+---------^---------------------------------------------------------------------+
          |
+---------|---------------------------------------------------------------------+
| Dedicated Long-Lived Worker Process (worker/baileys-worker.ts)                |
|                                                                               |
|  [ BaileysSocketManager ]                                                     |
|    - WebSocket lifecycle & event loop (BAIL-01)                                |
|    - QR code generation & pairing state (BAIL-02)                             |
|    - Reconnection backoff & health reporting (BAIL-03)                        |
|    - Multi-device auth credential serialization with AES-256-GCM              |
|    - Dispatches inbound messages to /api/baileys/inbound                      |
+-------------------------------------------------------------------------------+
```

---

## 2. Security & Compliance Guardrails

1. **Risk Disclosure Gating (BAIL-04):**
   - Unofficial WhatsApp client usage violates WhatsApp Terms of Service and introduces high risk of permanent phone number bans.
   - Sessions CANNOT be initialized unless `risk_acknowledged` is explicitly `true` in `baileys_sessions` (recorded with timestamp and user ID).
   - UI requires interactive confirmation checkbox before rendering any QR code or initializing pairing.
2. **Encrypted Session Persistence (BAIL-02):**
   - Baileys multi-device authentication credentials (creds, keys) are serialized and encrypted using AES-256-GCM (`encrypt` / `decrypt` with `process.env.ENCRYPTION_KEY`).
   - No raw keys or plaintext authentication tokens are stored in the database.
3. **Inbound Idempotency & Concurrency:**
   - Durable deduplication via `baileys_inbound_idempotency` with compound unique index `(account_id, message_id)`.
   - Monotonic fencing tokens and atomic claim RPCs prevent duplicate processing of retransmitted messages.
4. **Tenant Isolation:**
   - All session queries and inbound dispatches enforce `account_id` foreign key checks.
   - Cross-account session access is strictly prevented.

