# WACRM Phase 10 — Track A: Channel Compatibility Validation
**WhatsApp Cloud API, Telegram Bot API, Baileys & Channel Fallback Specifications**

---

## 1. Executive Summary

Typebot was originally engineered for rich web browsers (DOM elements, datepickers, file dropzones, full-screen iframes). Porting it to messaging channels requires strict protocol translation and fallback policies to conform to channel constraints.

This document establishes the verified interaction boundaries for **WhatsApp Cloud API**, **Telegram Bot API**, and **Baileys**, defining deterministic conversion rules so workflow state is never corrupted.

---

## 2. Channel Constraint Matrix

| Channel Constraint | WhatsApp Cloud API | Telegram Bot API | Baileys (Experimental) | Web Chat (Viewer) |
|---|---|---|---|---|
| **Max Message Text** | 4,096 characters | 4,096 characters | ~65,536 characters | Unlimited |
| **Interactive Buttons** | **Strict max 3 buttons**; titles $\le$ 20 chars; IDs $\le$ 256 chars. | **Unlimited grid**; titles $\le$ 64 chars; `callback_data` $\le$ 64 bytes. | Unofficial buttons (deprecated on personal WA; text fallback). | Unlimited HTML buttons. |
| **List Menus** | **Strict max 10 rows** across sections; row titles $\le$ 24 chars; row desc $\le$ 72 chars. | Inline keyboard pagination rows. | Numbered text list with regex capture. | Select / Dropdown menu. |
| **Media Attachments** | Image, Document, Audio, Video, Sticker. | Photo, Document, Audio, Voice, Video, Animation. | Native media sockets. | Direct image/video tags. |
| **Customer Window** | **Strict 24-hour service window**. Outbound after 24h requires approved template. | Unlimited (bots can message users anytime after start). | Unlimited (subject to account ban risk). | Session active until cookie expires. |
| **Formatting** | WhatsApp Markdown (`*bold*`, `_italic_`, `~strike~`, ````code````). | HTML tags (`<b>`, `<i>`, `<a>`, `<code>`) or MarkdownV2. | WhatsApp Markdown. | Full HTML / Markdown. |

---

## 3. Deterministic Block-to-Channel Fallback Rules

When a visual workflow designed for web is executed over WhatsApp or Telegram, the engine compiles blocks using the following deterministic fallback rules:

### 3.1 Button Blocks Fallback
- **WhatsApp Cloud API:**
  - $\le 3$ buttons: Compiles directly to Meta Interactive Quick Reply buttons.
  - $4$ to $10$ buttons: Automatically converts into a **Meta Interactive List Menu** (section titled "Select an option", each button becoming a list row).
  - $> 10$ buttons: Automatically compiles to a numbered text list prompt (`"Reply with a number:\n1. Option A\n2. Option B..."`), and the engine temporarily switches the input capture mode to integer matching.
- **Telegram Bot API:**
  - Compiles directly to an `InlineKeyboardMarkup` grid with 2 buttons per row.

### 3.2 Unsupported Web Input Blocks Fallback

| Typebot Web Block | WhatsApp Fallback Rule | Telegram Fallback Rule | Error Handling |
|---|---|---|---|
| **Date Input (Datepicker)** | Sends text prompt: *"Please reply with the date in YYYY-MM-DD format (e.g. 2026-11-15):"*. Validates reply with regex. | Sends text prompt or inline calendar keyboard bot. | If invalid format, reprompts up to 2 times before falling back to human handoff. |
| **File Upload Block** | Sends text prompt: *"Please attach and send your document or photo now:"*. | Sends text prompt: *"Please upload your file:"*. | Webhook receives inbound media ID, fetches media via Meta/Telegram API, stores in Supabase Storage, and assigns public URL to target variable. |
| **Payment Block (Stripe)** | Generates a Stripe Checkout Session URL and sends it as an interactive link button / text message: *"Tap here to complete payment: {{stripe_url}}"*. | Sends inline URL button pointing to Stripe Checkout. | Workflow suspends until Stripe webhook fires `checkout.session.completed`, which wakes the run. |
| **Rating / NPS (1–5 Stars)** | Compiles to 5 interactive list rows or buttons (`⭐ 1`, `⭐⭐ 2`, etc.). | Compiles to single-row 5-button inline keyboard (`[1] [2] [3] [4] [5]`). | User tap captured directly into numeric score variable. |
| **Picture Choice** | Sends numbered text list with image captions or dispatches images sequentially followed by selection buttons. | Sends photo group with inline selection keyboard. | State preserved deterministically. |

---

## 4. WhatsApp 24-Hour Policy Window Protection

Under Meta's Business Messaging Policy, free-form session messages cannot be sent after 24 hours have elapsed since the customer's last inbound message.
- **Engine Guard:** Before executing an auto-advancing step or sending a delay-timer message on WhatsApp, the engine checks:
  ```typescript
  const lastInboundAt = new Date(conversation.last_message_at).getTime();
  const isExpired = Date.now() - lastInboundAt > 24 * 60 * 60 * 1000;
  ```
- **Action on Expiry:**
  - If expired, the workflow CANNOT send free-form text.
  - The engine marks the run `status = 'paused_window_expired'`.
  - An event is logged to `contact_timeline_events`: `policy_window_expired`.
  - When the customer eventually texts back, the inbound webhook detects the paused run and resumes execution seamlessly.

---

## 5. Channel Compatibility Sign-Off

The fallback and compiler mechanisms preserve complete state integrity. A workflow authored once in the visual builder can execute reliably across WhatsApp Cloud API, Telegram, Baileys, and Web Chat without code modification.

