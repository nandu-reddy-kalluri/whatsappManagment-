# Phase 7 Plan 02: Telegram Outbound Dispatcher, Media Downloader & Fallback Recovery Summary

**Status:** Completed & Fully Verified  
**Date:** 2026-11-10  
**Phase:** 07 — Telegram Bot Integration  
**Plan:** 07-02  
**Requirement Covered:** TG-03 (Telegram Outbound Delivery, Formatting, Media Ingestion & Error Recovery)

---

## 1. Deliverables Executed

### 1.1 Telegram Outbound Dispatcher & HTML Formatter (`src/lib/telegram/dispatcher.ts`)
- **Markdown-to-Telegram-HTML Engine (`formatMarkdownForTelegram`):**
  - Translates CommonMark / GitHub markdown into Telegram Bot API compatible HTML formatting tags:
    - Code blocks (`\`\`\`lang\ncode\`\`\``) $\to$ `<pre><code>escaped_code</code></pre>`
    - Inline code (`\`code\``) $\to$ `<code>escaped_code</code>`
    - Links (`[text](url)`) $\to$ `<a href="url">text</a>`
    - Headings (`# Head`) $\to$ `<b>Head</b>`
    - Bold (`**bold**` / `__bold__`) $\to$ `<b>bold</b>`
    - Strikethrough (`~~strike~~`) $\to$ `<s>strike</s>`
    - Italics (`*italic*` / `_italic_`) $\to$ `<i>italic</i>`
  - Utilizes non-colliding placeholder sentinels (`@@@TG_CODE_BLOCK_${i}@@@` and `@@@TG_INLINE_CODE_${i}@@@`) preventing regex interference during bold/italic translation passes.
- **Message Chunking Algorithm (`chunkTelegramMessage`):**
  - Enforces Telegram Bot API 4,096-character limit per message payload.
  - Sequentially breaks text along paragraph boundaries (`\n\n`), sentence boundaries (`. `, `! `, `? `), and word boundaries (` `) before hard-slicing at limit.
- **Resilient Outbound Dispatcher (`dispatchTelegramOutbound`):**
  - Sends non-blocking chat action typing indicator (`sendChatAction(chatId, 'typing')`).
  - Supports inline keyboard button matrices (`inlineButtons`).
  - Handles HTTP 429 rate limiting with dynamic exponential backoff and jitter up to 3 attempts.
  - Implements automatic HTML parse fallback recovery: if Telegram rejects markdown/HTML formatting with `can't parse entities`, automatically strips tags and delivers the chunk as plaintext.

### 1.2 SSRF-Hardened Telegram Media Downloader (`src/lib/telegram/downloader.ts`)
- **API File Resolution (`downloadTelegramFile`):**
  - Resolves file download path via Telegram Bot API `getFile`.
  - Enforces strict 20MB file ceiling (`MAX_TELEGRAM_FILE_BYTES = 20 * 1024 * 1024`) prior to network streaming.
- **SSRF Defense & Network Safeguards:**
  - Validates destination URL against `isDeliverableUrl(downloadUrl)` preventing LAN / AWS metadata (169.254.169.254) / loopback egress.
  - Enforces manual redirects (`redirect: 'manual'`) preventing 3xx redirect bounce attacks.
  - Implements 15,000ms download timeout via `AbortSignal.timeout(15000)`.

---

## 2. Verification & Test Evidence

### 2.1 Unit & Integration Suites
- `src/lib/telegram/dispatcher.test.ts`:
  - `formatMarkdownForTelegram`: 4 tests (HTML character escaping, formatting tags, non-colliding code tokens, link syntax).
  - `chunkTelegramMessage`: 2 tests (message under 4096 limit, long message cleanly split without breaking mid-word).
  - `dispatchTelegramOutbound`: 2 tests (standard dispatch, HTTP 429 rate limit backoff and retry).
- `src/lib/telegram/downloader.test.ts`:
  - 3 tests: successful download from Telegram CDN, 20MB payload ceiling enforcement, SSRF private IP blocking.
- `src/lib/telegram/telegram.qa.test.ts`:
  - 3 tests: deeply nested formatting edge cases, long multi-paragraph chunk preservation, parse entity fallback recovery to plaintext.

### 2.2 Quality Gates
- `npm run typecheck` (`tsc --noEmit`): 0 errors across entire workspace.
- `npx eslint src/lib/telegram/ src/app/api/telegram/`: 0 errors, 0 warnings.
- `npx vitest run`: 216 test files passed, 2,329 individual tests passed, 0 failures.
- `npm run build` (`next build`): 66 static and dynamic routes compiled cleanly.

---

## 3. Requirements Acceptance Matrix

| Requirement | Description | Status | Verification |
|-------------|-------------|--------|--------------|
| **TG-01** | Telegram Bot Configuration & Secret Token Ingress | Completed | Plan 07-01 (`065_telegram_integration.sql`, `telegram_config`, AES-256-GCM token storage) |
| **TG-02** | Central Agent Runtime & Contact/Conversation Binding | Completed | Plan 07-01 (`adapter.ts`, `contacts.telegram_user_id`, `conversations.channel = 'telegram'`) |
| **TG-03** | Telegram Outbound Dispatcher, Media Ingestion & Reliability | Completed | Plan 07-02 (`dispatcher.ts`, `downloader.ts`, HTML translator, chunking, 429 retry, SSRF) |

