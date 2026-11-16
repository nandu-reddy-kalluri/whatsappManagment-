# Phase 7 Architecture: Telegram Bot Integration

**Phase:** Phase 7 — Telegram Integration  
**Goal:** Connect Telegram bots to the platform via the Central Agent Runtime.  
**Requirements:** `TG-01`, `TG-02`, `TG-03`  
**Status:** Approved & Ready for Wave Execution  

---

## 1. Architectural Overview & Data Flow

Phase 7 establishes a bidirectional enterprise event pipeline connecting Telegram Bot API webhooks and outbound messaging to the Central Agent Runtime (`executeCentralAgentRuntime`), allowing AI agents to seamlessly converse with Telegram users while supporting human handoff, flows, and media attachments.

```
                    ┌──────────────────────────────────────────────┐
                    │               Telegram Bot API               │
                    └──────────────────────┬───────────────────────┘
                                           │ POST /api/telegram/webhook?token=<hash>
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │       Secret Token & Header Validator        │
                    │   (X-Telegram-Bot-Api-Secret-Token check)    │
                    └──────────────────────┬───────────────────────┘
                                           │ Valid Token (200 OK)
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │   Telegram Inbound Idempotency & Fencing     │
                    │       (Migration 065: update_id claim)       │
                    └──────────────────────┬───────────────────────┘
                                           │ Unclaimed Update Lease
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │     Telegram Inbound Normalizer & Mapper     │
                    │   (User -> Contact, Chat -> Conversation)    │
                    └──────────────────────┬───────────────────────┘
                                           │ Normalized Inbound Turn
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │            Turn Routing Engine               │
                    │   (Flows -> Human Handoff -> AI Runtime)     │
                    └──────────────────────┬───────────────────────┘
                                           │
                        ┌──────────────────┴──────────────────┐
                        ▼                                     ▼
             Human Handed Off? (AI paused)       Central Agent Runtime
                        │                                     │
                        ▼ (Silence)                           ▼ Outbound Reply
                    ┌──────────────────────────────────────────────┐
                    │         Telegram Outbound Dispatcher         │
                    │ (HTML formatting, 4096-char chunking, media) │
                    └──────────────────────┬───────────────────────┘
                                           │ POST https://api.telegram.org/bot<token>/...
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │           Telegram Bot API Delivery          │
                    └──────────────────────────────────────────────┘
```

---

## 2. Key Architecture Pillars

### A. Database Migration 065: Telegram Config, Contacts Extension & Idempotency
1. **`telegram_config` Table:**
   - Account-level bot registration (`bot_token` encrypted via AES-256-GCM, `bot_username`, `bot_id`, `secret_token`, `status`, `webhook_url`).
   - RLS policies enforcing tenant isolation (`is_account_member(account_id)`).
2. **`contacts` and `conversations` Extensions:**
   - `contacts.telegram_user_id` (bigint, unique per account).
   - `contacts.telegram_username` (text).
   - `conversations.channel` (text default `'whatsapp'` check `('whatsapp', 'telegram', 'baileys')`).
3. **`telegram_inbound_idempotency` Table:**
   - Atomic deduplication on `(account_id, update_id)` with `fencing_token`, 60-second lease timeout, and stored procedure `claim_telegram_inbound_lease`.

### B. Inbound Normalization & Webhook Authentication
- **Authentication:** Validates header `X-Telegram-Bot-Api-Secret-Token` against the decrypted `secret_token` stored in `telegram_config`.
- **Event Normalization:** Maps Telegram `Update`:
  - `message.text` -> normalized inbound turn.
  - `message.photo` / `message.voice` / `message.document` / `message.audio` -> media references.
  - `callback_query` -> interactive quick-reply button taps.
- **Identity Resolution:**
  - Finds or creates contact using `(account_id, telegram_user_id)`.
  - Sets phone to empty string or virtual Telegram identifier to comply with existing constraints.
  - Resolves conversation thread pinned to `channel = 'telegram'`.

### C. Central Agent Runtime Integration
- Inbound Telegram turns pass into `executeCentralAgentRuntime` with `channel: 'telegram'`.
- All prompt-injection defenses (XML boundary tags, sanitizer) apply equally to Telegram user text and voice transcriptions.
- Operator handoff (`ai_autoreply_disabled = true`) halts AI auto-replies until resumed via `/api/conversations/[id]/resume-ai`.

### D. Outbound Dispatcher & Telegram Formatting
- Translates CommonMark markdown into Telegram-safe HTML (`<b>`, `<i>`, `<s>`, `<code>`, `<pre>`, `<a href="...">`).
- Splits text into sequential chunks at sentence/paragraph boundaries within Telegram's 4,096-character limit.
- Supports `sendMessage`, `sendPhoto`, `sendVoice`, `sendDocument`, and `sendChatAction` (typing indicator).
- Retries with exponential backoff on HTTP 429 (`parameters.retry_after`) and network blips.

