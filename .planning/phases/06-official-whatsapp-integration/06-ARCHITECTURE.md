# Phase 6 Architecture: Official WhatsApp Cloud API Integration (Refined)

**Phase:** Phase 6 — Official WhatsApp Cloud API Integration  
**Goal:** Connect official WhatsApp Business Cloud API webhooks and outbound messaging directly to the Central Agent Runtime.  
**Requirements:** `WABA-01`, `WABA-02`, `WABA-03`, `WABA-04`, `WABA-05`  
**Status:** Architecture Refined & Approved · Ready for Wave Execution

---

## 1. Architectural Overview & Data Flow

Phase 6 establishes the enterprise event pipeline connecting Meta's official WhatsApp Business Cloud API to the Central Agent Runtime (`executeCentralAgentRuntime`), replacing legacy isolated auto-reply pathways while preserving deterministic flow engines and automation triggers.

```
                  ┌──────────────────────────────────────────────┐
                  │             Meta Cloud API Webhook           │
                  └──────────────────────┬───────────────────────┘
                                         │ POST /api/whatsapp/webhook
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │   Raw-Body HMAC-SHA256 Signature Validator   │
                  │        (timingSafeEqual, app_secret)         │
                  └──────────────────────┬───────────────────────┘
                                         │ Valid Signature (200 OK)
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │    Persistent Idempotency Engine (Migration  │
                  │    064): Atomic Claim, Fencing Token, Lease  │
                  │   (PROCESSING, COMPLETED, FAILED_RETRYABLE)  │
                  └──────────────────────┬───────────────────────┘
                                         │ Unclaimed Inbound Lease
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │          Message Debouncing Buffer           │
                  │        (3-5s Burst Message Aggregator)       │
                  └──────────────────────┬───────────────────────┘
                                         │ Aggregated Turn Payload
                                         ▼
                     Is Voice Note? ──► Yes ──► SSRF-Safe Media Downloader
                            │                     (Magic bytes: Ogg, MP4, AMR, MP3)
                            │                               │
                            │                               ▼
                            │                   Whisper Transcriber
                            │               (OpenAI primary, Groq fallback)
                            │                               │
                            ▼                               ▼
                  ┌──────────────────────────────────────────────┐
                  │       Pre-Flight 24h Customer Care Gate      │
                  │          (diff = NOW() - last_inbound)       │
                  └──────────────────────┬───────────────────────┘
                                         │ Window Open (<= 24h)
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │            Central Agent Runtime             │
                  │   (ReAct Loop, Tools, RAG Grounding, Safety) │
                  └──────────────────────┬───────────────────────┘
                                         │ Outbound Reply / Handoff
                                         ▼
               Handoff? ──► Yes ──► Atomic State Transition
                  │                  (ai_autoreply_disabled = true,
                  │                   status = 'pending', assigned = null)
                  ▼ No
     Pre-Flight Outbound Check (<= 24h?)
       ├── Valid ──► Meta Graph API Outbound Dispatcher (sendTextMessage / sendInteractive)
       └── Expired ──► Approved Meta HSM Template Fallback (Never assume; check APPROVED status)
```

---

## 2. Mandatory Architectural Refinements

### A. Database Migration 064: Persistent Inbound Idempotency Table
- **File:** `supabase/migrations/064_whatsapp_inbound_idempotency.sql` (Strictly local, additive, immutable historical 001–063 preserved).
- **Owner:** Backend Engineer.
- **Schema Design:**
  ```sql
  CREATE TABLE IF NOT EXISTS public.whatsapp_inbound_idempotency (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    wamid text NOT NULL,
    status text NOT NULL CHECK (status IN ('PROCESSING', 'COMPLETED', 'FAILED_RETRYABLE', 'FAILED_FATAL')),
    lease_holder text NOT NULL,
    lease_expires_at timestamptz NOT NULL,
    fencing_token bigint NOT NULL DEFAULT 1,
    attempt_count integer NOT NULL DEFAULT 1,
    max_attempts integer NOT NULL DEFAULT 3,
    conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
    error_reason text,
    created_at timestamptz NOT NULL DEFAULT NOW(),
    updated_at timestamptz NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_whatsapp_inbound_account_wamid UNIQUE (account_id, wamid)
  );

  CREATE INDEX IF NOT EXISTS idx_whatsapp_inbound_idempotency_stale
    ON public.whatsapp_inbound_idempotency(status, lease_expires_at)
    WHERE status = 'PROCESSING';
  ```

### B. Strengthened Idempotency Protocol
1. **Atomic Claiming:** Uses `INSERT ... ON CONFLICT (account_id, wamid) DO UPDATE` to claim or reclaim the message atomically.
2. **Fencing Tokens:** Every lease claim or renewal increments `fencing_token`. Subsequent database updates and outbound message dispatches assert `WHERE fencing_token = :token`, preventing split-brain writes if a stalled worker resumes after lease expiration.
3. **Lease Renewal:** Long-running turns (multi-step tool loops or RAG lookups) issue heartbeats extending `lease_expires_at = NOW() + INTERVAL '30 seconds'`.
4. **Crash Recovery:** When `lease_expires_at < NOW()`, the lease is considered abandoned by a crashed worker and can be reclaimed by subsequent webhooks or a recovery sweep.
5. **Differentiated Failure States:** 
   - Network timeouts and provider rate limits transition to `FAILED_RETRYABLE` (eligible for redelivery).
   - Malformed payloads or invalid contacts transition to `FAILED_FATAL` (prevents poison-pill retry loops).
   - A message is never permanently dropped on an initial transient failure.

### C. Multi-Format Audio Signature Validation (Beyond `OggS`)
WhatsApp voice notes arrive in diverse formats depending on the client (iOS, Android, WhatsApp Web, Desktop, forwarded audio). The pipeline implements multi-format binary magic-byte inspection:
- **`audio/ogg; codecs=opus` / `audio/ogg`:** Magic bytes `OggS` (`0x4F 0x67 0x67 0x53`).
- **`audio/mp4` / `audio/m4a` / `audio/aac`:** ISO Base Media File header (`ftyp` at offset 4: `0x66 0x74 0x79 0x70`), or ADTS sync word (`0xFF 0xF1` / `0xFF 0xF9`).
- **`audio/amr`:** Adaptive Multi-Rate header `#!AMR` (`0x23 0x21 0x41 0x4D 0x52`).
- **`audio/mpeg` (MP3):** ID3 tag header `ID3` (`0x49 0x44 0x33`) or MPEG frame sync (`0xFF 0xFB`, `0xFF 0xF3`, `0xFF 0xF2`).
- **`audio/wav`:** RIFF header `RIFF....WAVE` (`0x52 0x49 0x46 0x46`).
- **Security Policy:** Reject any upload where the Content-Type header does not match the actual binary magic-byte signature.

### D. Meta Webhook HMAC-SHA256 Signature Authentication
- Authenticates against raw request body (`readCappedBody`) before JSON parsing.
- Verifies header `X-Hub-Signature-256: sha256={hash}`.
- Secret evaluation: tests secrets from `META_APP_SECRET` env var and per-account decrypted `app_secret` from `whatsapp_config`.
- Constant-time comparison via `crypto.timingSafeEqual` prevents timing side-channel attacks.
- Missing or invalid signatures terminate with HTTP `401 Unauthorized` without database or runtime execution.

### E. Execution Infrastructure: Next.js `after()` vs Durable Job Processing
1. **Analysis of Next.js `after()`:**
   - Runs in the serverless execution context after returning HTTP 200 to Meta.
   - Pro: Sub-second latency for immediate conversational response.
   - Con: Subject to serverless timeouts (`maxDuration = 60`) and cold-start process termination.
2. **Analysis of Queue / Job Processing:**
   - Pro: Guaranteed execution with dead-letter queues.
   - Con: Polling intervals add 1–3s latency, harming conversational flow.
3. **Selected Hybrid Architecture:**
   - **Primary Dispatch via `after()`:** Initiates turn execution immediately upon receipt.
   - **Database Lease Safety (`whatsapp_inbound_idempotency`):** Persists the processing lease before the turn starts.
   - **Durable Crash-Recovery Sweep:** If `after()` crashes or times out, the lease expires (`lease_expires_at < NOW()`). The existing platform cron sweep (`/api/automations/cron`) detects expired leases and re-enqueues processing.

### F. Conversation State Machine & Explicit AI Resume Semantics
- **Schema Alignment:**
  - `conversations.status`: `open` (active conversation), `pending` (handed off, awaiting human operator triage), `closed` (resolved).
  - `conversations.ai_autoreply_disabled`: Boolean flag.
  - `conversations.assigned_agent_id`: UUID of human operator.
- **Handoff State Transition:**
  - When `human_handoff` tool executes, atomically update:
    `ai_autoreply_disabled = true`, `status = 'pending'`, `assigned_agent_id = null`, `ai_handoff_summary = reason`.
  - Setting `assigned_agent_id = null` routes the thread into the unassigned triage queue in the Unified Inbox.
- **Sticky Resume Lock:**
  - Inbound messages check `if (conv.ai_autoreply_disabled) return;` at entry, guaranteeing the bot stays silent.
  - Only an explicit human operator action sending `POST /api/conversations/[id]/resume-ai` can set `ai_autoreply_disabled = false`.

### G. Pre-Flight 24-Hour Customer Care Window Enforcement
- Validate `Date.now() - new Date(conversation.last_inbound_message_at).getTime() <= 24 * 60 * 60 * 1000` immediately before dispatching free-form text.
- If expired mid-turn, block free-form text and fall back to approved HSM templates.
- **Template Verification:** Query `message_templates` verifying `status = 'APPROVED'` and matching language. Never assume approval.

---

## 3. Plan Decomposition & Dependencies

```mermaid
flowchart TD
    Plan01["Plan 06-01: WhatsApp Cloud Adapter & Central Runtime Pipeline<br/>(WABA-01)"] --> Plan02["Plan 06-02: Persistent Idempotency, Debouncing & 24h Service Window<br/>(WABA-02, WABA-03)"]
    Plan02 --> Plan03["Plan 06-03: Voice Transcription & Human Handoff Controls<br/>(WABA-04, WABA-05)"]
```
