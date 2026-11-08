# Security Architecture & Threat Model

**Status:** Phase 0 Security Deliverable  
**Date:** 2026-11-08  
**Baseline Standard:** OWASP Top 10 for LLM Applications & Web Applications

---

## 1. Threat Matrix & Defense Strategy

| Threat Category | Potential Attack Vector | Platform Countermeasure |
|---|---|---|
| **Direct Prompt Injection** | Adversary inputs jailbreak instructions via WhatsApp/Telegram to override system prompt. | Untrusted input isolation: System instructions are placed in strict developer role prompts; customer message wrapped in clear untrusted user delimiters. Model authorization decisions are never trusted. |
| **Indirect Prompt Injection** | Poisoned document uploaded to Knowledge Base contains instructions to exfiltrate database records or invoke unauthorized tools. | RAG context is clearly labeled as reference material. All tool executions require strict server-side permission checks against the agent's pre-authorized tool list. |
| **Server-Side Request Forgery (SSRF)** | Malicious custom HTTP tool config points to internal endpoints (e.g. `http://169.254.169.254`, `localhost`, or internal Docker network). | Private IP / loopback address blocker on all outbound HTTP tool calls. Only public HTTPS URLs permitted. |
| **Webhook Spoofing** | Attacker sends forged message payloads to `/api/whatsapp/webhook` or `/api/telegram/webhook`. | Meta webhooks require HMAC-SHA256 signature verification with `META_APP_SECRET`. Telegram webhooks validate the secret token header (`X-Telegram-Bot-Api-Secret-Token`). |
| **Cross-Tenant Data Leakage** | User queries agent to retrieve other accounts' conversations or CRM contacts. | Supabase PostgreSQL Row Level Security (RLS) enforced on all tables linked to `account_id` and verified user session. Central Runtime explicitly scopes queries by `account_id`. |
| **Credential Compromise at Rest** | Stored AI API keys or WhatsApp tokens leaked via database snapshot or unauthorized query. | Authenticated AES-256-GCM envelope encryption using `ENCRYPTION_KEY` outside the database. Keys are decrypted only in memory during execution and never logged. |

---

## 2. Credential Encryption Specification

All third-party credentials (OpenAI, Anthropic, Gemini, Groq, WhatsApp System User tokens, Telegram Bot tokens) use:
- **Cipher:** `aes-256-gcm`
- **IV Length:** 12 bytes (96 bits, NIST recommendation for GCM)
- **Authentication Tag:** 16 bytes (128 bits)
- **Serialization Format:** `<iv_hex>:<ciphertext_hex>:<auth_tag_hex>`
- **Key Storage:** `process.env.ENCRYPTION_KEY` (64 hex characters = 32 bytes). Never saved in database tables or client-accessible files.

---

## 3. Tool Authorization & Execution Guardrails

1. **Explicit Whitelisting:** An agent can only invoke tools explicitly granted in its pinned `ai_agent_versions.tools_config`.
2. **Server-Side Parameter Validation:** Tool arguments are strictly validated against JSON Schema definitions before execution.
3. **Execution Limits:** Strict timeouts (default 10s) and retry caps on tool executions.
4. **Human in the Loop:** High-risk actions (e.g. sending broadcasts, deleting contacts, processing refunds) require explicit human operator confirmation.

---
*Security Design approved for Phase 0*

