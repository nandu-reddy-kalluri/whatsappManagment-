# WACRM Typebot Full Integration – Wave 4 Architectural Contract & Specification
**Document ID**: ADR-TYPEBOT-WAVE-4-INGRESS-ADAPTER  
**Version**: 1.0.0  
**Status**: APPROVED & SIGNED-OFF  
**Lead Architect**: Lead Technical Architect (WACRM Core)  
**Target Reference**: Typebot Upstream `v3.19.1` (`packages/whatsapp`, `packages/bot-engine`, `packages/chat-api`, `packages/rich-text`)  
**Pinned Commit**: `a4d1862cb8cbfeee40fe5ff27efbd07e57ced5a4`  
**Core Objective**: WhatsApp Cloud API & Omnichannel Runtime Ingress Adapter enabling full bidirectional execution of Typebot workflows over WhatsApp, Telegram, and Baileys.

---

## 1. Executive Summary & Architectural Scope

Building on Wave 1 (Dockerized Multi-Service Deployment), Wave 2 (Single-Sign-On & Shared Database Foundations), and Wave 3 (Native Typebot Serialization & Bidirectional Schema Migration), **Wave 4** establishes the **Omnichannel Runtime Ingress & Execution Adapter**.

This layer enables WACRM to execute native Typebot v6 workflows across messaging channels (primarily WhatsApp Cloud API, with Telegram and Baileys interoperability) with complete conversational fidelity, real-time message translation, rock-solid session state management, and strict multi-tenant isolation (`account_id`).

### Key Deliverables:
1. **Dual-Mode Runtime Architecture**:
   - **Mode A (Viewer HTTP Client)**: Remote orchestration proxying chat turns to upstream Typebot Viewer (`http://localhost:8081` / `TYPEBOT_VIEWER_URL`).
   - **Mode B (In-Process Engine Fallback)**: Zero-dependency, embedded high-fidelity execution engine operating directly against WACRM's canonical Typebot graph (`src/lib/typebot/types.ts`).
2. **Typebot Session State Engine (`src/lib/typebot/session.ts`)**:
   - Strongly-typed session tracking (`TypebotSessionState`), JSONB variable storage, visited edge history, active block pointer, and configurable TTL expiration.
3. **Inbound Webhook Normalization & Ingress Adapter (`src/lib/typebot/ingress.ts`)**:
   - Universal inbound mapper translating WhatsApp text, interactive button clicks, list row selections, quick reply templates, and media attachments into canonical Typebot input messages.
4. **Outbound Omnichannel Delivery Pipeline (`src/lib/typebot/markdown.ts`, `src/lib/typebot/outbound.ts`)**:
   - High-fidelity Slate RichText AST compiler targeting WhatsApp/Telegram markdown formatting.
   - Intelligent interactive choice multiplexer: 1–3 choices &rarr; WhatsApp Interactive Buttons; 4–10 choices &rarr; WhatsApp Interactive List; &gt;10 choices &rarr; Numbered text prompt fallback.
   - Dispatch through existing unified sending engine `src/lib/flows/meta-send.ts`.
5. **Webhook Pipeline Integration in `src/app/api/whatsapp/webhook/route.ts`**:
   - Deterministic priority routing: Active Typebot Session &rarr; Active Flow Run &rarr; Typebot Entry Trigger &rarr; Flow Entry Trigger &rarr; Automations &rarr; Central Agent AI Reply.
6. **Hardened Concurrency, Anti-SSRF, and Multi-Tenancy**:
   - Message-level deduplication (`meta_message_id`), atomic compare-and-swap (CAS) transitions, isolated tenant credentials, and strict SSRF barriers on external webhooks.

---

## 2. Architectural Pattern: Dual-Mode Runtime Ingress

To ensure 100% upstream fidelity while guaranteeing zero single-point-of-failure (SPOF) downtime, Wave 4 introduces the **Dual-Mode Runtime Ingress Pattern**:

```
                         ┌──────────────────────────────────────────────┐
                         │   Meta WhatsApp / Telegram Inbound Webhook   │
                         └──────────────────────┬───────────────────────┘
                                                │
                                                ▼
                         ┌──────────────────────────────────────────────┐
                         │   WACRM Ingress Router (route.ts)            │
                         └──────────────────────┬───────────────────────┘
                                                │
                                                ▼
                         ┌──────────────────────────────────────────────┐
                         │   Typebot Ingress Adapter (ingress.ts)       │
                         └──────────────────────┬───────────────────────┘
                                                │
                         ┌──────────────────────┴──────────────────────┐
                         │ Mode Selector & Circuit Breaker              │
                         └──────────────┬──────────────────────────────┘
                                        │
                 ┌──────────────────────┴──────────────────────┐
                 │                                             │
                 ▼ [Mode A: Viewer Online]                     ▼ [Mode B: Fallback / Embedded]
   ┌───────────────────────────────┐             ┌───────────────────────────────┐
   │ Typebot Viewer HTTP Client    │             │ WACRM In-Process Engine       │
   │ (POST /v1/typebots/.../start) │             │ (src/lib/typebot/engine.ts)   │
   │ (POST /v1/sessions/.../cont)  │             │ Canonical AST Walk Forward    │
   └─────────────┬─────────────────┘             └─────────────┬─────────────────┘
                 │                                             │
                 │ Returns ContinueChatResponse                │ Returns Step Execution Result
                 └──────────────────────┬──────────────────────┘
                                        │
                                        ▼
                         ┌──────────────────────────────────────────────┐
                         │   Outbound Dispatcher (meta-send.ts)        │
                         │   - Slate AST -> WhatsApp Markdown           │
                         │   - Buttons (<=3) / Lists (4-10) / Media    │
                         └──────────────────────────────────────────────┘
```

### 2.1 Mode A: Remote Typebot Viewer HTTP Client (`viewer-client.ts`)
- **Target Endpoint**: Configured via `TYPEBOT_VIEWER_URL` (default `http://localhost:8081`).
- **Protocols**:
  - `POST /api/v1/typebots/{publicId}/startChat`
  - `POST /api/v1/sessions/{sessionId}/continueChat`
- **Payload Mapping**:
  - Outgoing message passed as canonical `Message` (`{ type: "text", text: string, metadata?: { replyId?: string } }`).
  - Sets `textBubbleContentFormat: "richText"` to receive full Slate AST for lossless formatting.
- **Circuit Breaker Policy**:
  - **Threshold**: 3 consecutive HTTP 5xx errors or timeouts (> 2500ms).
  - **Action**: Tripped breaker automatically routes subsequent turns for that account/session to **Mode B**.
  - **Half-Open Probe**: Periodic health check (`GET /api/healthz`) every 30 seconds to resume Mode A when container recovers.

### 2.2 Mode B: High-Fidelity In-Process Engine Fallback (`runtime.ts`)
- **Execution Mechanism**: Pure TypeScript in-process graph walker operating on canonical `TypebotV6` schema stored in WACRM PostgreSQL (`typebots` / `flows`).
- **Capabilities**:
  - Linear block execution within groups (`groups[].blocks[]`).
  - Edge traversal (`edges[]`) matching `from.blockId` and `from.itemId`.
  - Condition evaluation: `Equal to`, `Not equal to`, `Contains`, `Does not contain`, `Greater than`, `Less than`, `Is set`, `Is empty`.
  - Variable mutation: `Set variable` expressions, constant assignments, string interpolations.
  - Delay handling: `Wait` blocks.
  - Safe HTTP Requests: Delegated to SSRF-hardened `executeSafeHttpFetch` with 10s ceiling and private IP rejection.
  - Dynamic input suspension: Halts immediately at any `InputBlock` (`choice input`, `text input`), persists state, and awaits next webhook turn.
- **Zero-Dependency Guarantee**: Runs seamlessly even if Docker or Typebot Viewer containers are stopped, preserving core customer communication uninterrupted.

---

## 3. Data Model for Typebot Sessions

Conversational session state is persisted with complete tenant isolation and atomic step locking.

### 3.1 TypebotSessionState Interface (`src/lib/typebot/types.ts`)

```typescript
export type TypebotChannel = 'whatsapp' | 'telegram' | 'baileys';
export type TypebotRuntimeMode = 'viewer' | 'in_process';
export type TypebotSessionStatus = 'active' | 'waiting_input' | 'completed' | 'failed' | 'expired';

export interface TypebotVariableValue {
  id: string;
  name: string;
  value: unknown;
  isSessionVariable?: boolean;
}

export interface TypebotSessionState {
  id: string;                                 // Internal session UUID
  accountId: string;                          // Multi-tenant isolation key
  typebotId: string;                          // Target Typebot ID (UUID or cuid)
  publicId?: string;                          // Published public bot ID
  contactId: string;                          // WACRM contact reference
  conversationId: string;                     // WACRM thread reference
  channel: TypebotChannel;                    // Inbound channel
  runtimeMode: TypebotRuntimeMode;            // 'viewer' or 'in_process'
  status: TypebotSessionStatus;               // Lifecycle state
  
  // Execution graph pointers
  currentGroupId?: string;                    // Active group ID in Typebot graph
  currentBlockId?: string;                    // Active block ID
  waitingForInputBlock?: {
    id: string;
    type: string;                             // e.g. 'choice input', 'text input'
    options?: Record<string, unknown>;
    variableId?: string;
  };

  // State payloads
  variables: Record<string, unknown>;         // Key-value store for {{variables}}
  visitedEdgeIds: string[];                   // Graph cycle detection & breadcrumbs
  lastPromptMessageId?: string;               // Outgoing WhatsApp wamid of last prompt
  lastInboundMessageId?: string;              // Inbound WhatsApp wamid for idempotency
  viewerSessionId?: string;                   // Upstream Typebot Viewer session ID (Mode A)
  
  // Execution metadata
  stepCount: number;                          // Infinite loop guard (< 100 steps/turn)
  expiresAt: string;                          // ISO timestamp (default: 4 hours from last turn)
  createdAt: string;
  updatedAt: string;
}
```

### 3.2 Database Schema: `typebot_sessions`

To avoid polluting WACRM's existing `flow_runs` table while maintaining identical operational ergonomics, a dedicated table is specified:

```sql
-- Migration: 073_typebot_sessions.sql

CREATE TABLE IF NOT EXISTS typebot_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  typebot_id TEXT NOT NULL,
  public_id TEXT,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'telegram', 'baileys')),
  runtime_mode TEXT NOT NULL DEFAULT 'viewer' CHECK (runtime_mode IN ('viewer', 'in_process')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'waiting_input', 'completed', 'failed', 'expired')),
  
  current_group_id TEXT,
  current_block_id TEXT,
  waiting_for_input_block JSONB,
  
  variables JSONB NOT NULL DEFAULT '{}'::jsonb,
  visited_edge_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_prompt_message_id TEXT,
  last_inbound_message_id TEXT,
  viewer_session_id TEXT,
  
  step_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '4 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Partial unique index: Exactly one active or waiting Typebot session per contact per account
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_typebot_session_per_contact
  ON typebot_sessions (account_id, contact_id)
  WHERE status IN ('active', 'waiting_input');

-- Index for expiration cleanup and timeout resolution
CREATE INDEX IF NOT EXISTS idx_typebot_sessions_expiry
  ON typebot_sessions (status, expires_at)
  WHERE status IN ('active', 'waiting_input');

-- Index for conversation thread lookups
CREATE INDEX IF NOT EXISTS idx_typebot_sessions_conversation
  ON typebot_sessions (conversation_id, account_id);

-- Enable Row Level Security (RLS)
ALTER TABLE typebot_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "typebot_sessions_tenant_isolation"
  ON typebot_sessions
  FOR ALL
  USING (account_id = current_setting('app.current_account_id', true)::uuid);
```

---

## 4. Inbound Parsing and Mapping Specification

Incoming payloads from Meta Cloud API or Telegram are parsed into a normalized intermediate representation before handoff to the runtime engine.

### 4.1 Input Ingress Event Normalizer (`ingress.ts`)

```typescript
export interface NormalizedTypebotInbound {
  type: 'text' | 'button_reply' | 'list_reply' | 'media';
  text: string;
  replyId?: string;                           // Button or list row ID (maps to Typebot itemId)
  mediaUrl?: string;                          // Resolved public or storage URL
  mediaType?: 'image' | 'video' | 'audio' | 'document';
  rawMessageId: string;                       // Meta wamid or Telegram message_id
  contactPhone?: string;
  contactName?: string;
}
```

### 4.2 Inbound Mapping Rules

| Inbound WhatsApp Event Type | Meta Payload Inspection | Normalized Typebot Representation | Typebot Engine Resolution |
|---|---|---|---|
| **Plain Text** | `message.type === 'text'` &rarr; `message.text.body` | `{ type: 'text', text: body, rawMessageId: id }` | Saved to variable if waiting on `text input`; matches choice item content if waiting on `choice input`. |
| **Interactive Button Reply** | `message.type === 'interactive' && interactive.type === 'button_reply'` &rarr; `button_reply.id`, `button_reply.title` | `{ type: 'button_reply', text: title, replyId: id, rawMessageId: id }` | Evaluates `edges` where `edge.from.itemId === replyId` or `edge.from.blockId === waitingBlockId`. Advances directly to target group. |
| **Interactive List Reply** | `message.type === 'interactive' && interactive.type === 'list_reply'` &rarr; `list_reply.id`, `list_reply.title` | `{ type: 'list_reply', text: title, replyId: id, rawMessageId: id }` | Evaluates choice item outgoing edge where `edge.from.itemId === replyId`. |
| **Template Quick Reply** | `message.type === 'button'` &rarr; `button.text`, `button.payload` | `{ type: 'button_reply', text: button.text, replyId: button.payload \|\| button.text }` | Matches choice button payload or text. |
| **Image Attachment** | `message.type === 'image'` &rarr; `image.id`, `image.caption` | `{ type: 'media', mediaType: 'image', mediaUrl, text: caption \|\| '' }` | Saves media URL to `file input` variable or attaches to session attachments. |
| **Voice / Audio Note** | `message.type === 'audio'` &rarr; `audio.id` | `{ type: 'media', mediaType: 'audio', mediaUrl, text: transcribedText }` | Inbound voice notes are auto-transcribed via `transcribeVoiceNote()`. Transcribed text is supplied to `text input` blocks while raw audio URL is stashed in `{{_last_audio_url}}`. |
| **Document Attachment** | `message.type === 'document'` &rarr; `document.id`, `document.filename` | `{ type: 'media', mediaType: 'document', mediaUrl, text: filename \|\| '' }` | Saves to variable if waiting on `file input`. |

---

## 5. Outbound Delivery Pipeline & Omnichannel Serialization

The Typebot runtime produces an array of `messages` (bubbles) and an optional `input` prompt. The Outbound Delivery Pipeline converts these structures into native WhatsApp/Telegram messages using `src/lib/flows/meta-send.ts`.

### 5.1 Slate RichText to WhatsApp Markdown Compiler (`markdown.ts`)

Typebot text bubbles contain Slate AST elements (`content.richText`). WhatsApp supports a proprietary subset of Markdown (not standard CommonMark).

#### Compiler Specification:
```typescript
/**
 * Compiles Typebot Slate AST into WhatsApp-compliant markdown string.
 * Flavour rules:
 * - Bold: *text*
 * - Italic: _text_
 * - Strikethrough: ~text~
 * - Monospace / Code: ```text```
 * - Hyperlinks: Label (url) or raw url (WhatsApp does NOT support [label](url))
 * - Paragraphs: Double newline separation
 * - Variable Interpolation: Replaces {{var_name}} with session value
 */
export function compileSlateToWhatsAppMarkdown(
  richText: SlateElement[] | Descendant[],
  variables: Record<string, unknown> = {}
): string;
```

#### Syntax Mapping Matrix:
| Slate AST Element / Leaf | Markdown Output | WhatsApp Mobile Render | Note |
|---|---|---|---|
| `{ text: "sample", bold: true }` | `*sample*` | **sample** | Asterisk delimiter |
| `{ text: "sample", italic: true }` | `_sample_` | *sample* | Underscore delimiter |
| `{ text: "sample", underline: true }` | `sample` | sample | WhatsApp lacks native underline; rendered clean |
| `{ text: "sample", strikethrough: true }` | `~sample~` | ~~sample~~ | Tilde delimiter |
| `{ text: "sample", code: true }` | ````sample```` | `sample` | Triple backticks |
| `{ type: "a", url: "https://...", children: [{ text: "Click" }] }` | `Click (https://...)` | Click (https://...) | WhatsApp does not support markdown links |
| `{ type: "p", children: [...] }` | `...\n\n` | Paragraph with spacing | Empty paragraphs collapse to single newline |

### 5.2 Outbound Choice Input Multiplexer

When the bot presents choices (`ChoiceInputBlock` or `buttonsInputSchemas.v6`), the adapter selects the optimal WhatsApp messaging primitive based on item count:

```
                          ┌───────────────────────────────┐
                          │    Choice Input Resolution    │
                          └───────────────┬───────────────┘
                                          │
                  ┌───────────────────────┼───────────────────────┐
                  ▼                       ▼                       ▼
            [1 to 3 Items]          [4 to 10 Items]         [> 10 Items]
      ┌───────────────────────┐ ┌───────────────────────┐ ┌───────────────────────┐
      │ Interactive Buttons   │ │ Interactive List      │ │ Numbered Text Menu    │
      │ engineSendInteractive │ │ engineSendInteractive │ │ engineSendText        │
      │ Buttons()             │ │ List()                │ │ (Numbered items +     │
      │ Title <= 20 chars     │ │ Title <= 24 chars     │ │  fuzzy reply parser)  │
      └───────────────────────┘ └───────────────────────┘ └───────────────────────┘
```

#### Constraint Enforcement Table:
1. **Interactive Buttons (1 to 3 items)**:
   - Call: `engineSendInteractiveButtons({ bodyText, buttons })`
   - `buttons`: `items.map(item => ({ id: item.id, title: truncate(item.content, 20) }))`
   - Prompt body text taken from preceding text bubble (truncated to 1024 characters per Meta API).
2. **Interactive List (4 to 10 items)**:
   - Call: `engineSendInteractiveList({ bodyText, buttonLabel, sections })`
   - `buttonLabel`: Options button label (default `"Options"`, max 20 chars).
   - `sections`: Single section `"Choices"` containing up to 10 rows.
   - Row title capped at 24 chars; description capped at 72 chars.
3. **Numbered Text Fallback (> 10 items)**:
   - Meta hard-limits interactive lists to 10 rows.
   - For > 10 items, format as numbered text message:
     ```
     Please select an option by replying with its number:
     1. First Option
     2. Second Option
     ...
     12. Twelfth Option
     ```
   - Inbound parser automatically matches integer reply `N` to `items[N - 1].id`.

### 5.3 Media Bubble Output
- **Image**: `engineSendMedia({ kind: 'image', link: bubble.content.url, caption })`
- **Video**: `engineSendMedia({ kind: 'video', link: bubble.content.url, caption })`
- **Audio**: `engineSendMedia({ kind: 'audio', link: bubble.content.url })`
- **Embed / Document**: `engineSendMedia({ kind: 'document', link: bubble.content.url, filename })`

---

## 6. Ingress Router Lifecycle & Priority Ordering in Webhook Route

In `src/app/api/whatsapp/webhook/route.ts`, the order of execution must guarantee that an active interactive conversation takes total precedence over static keyword triggers, while accounts without Typebots incur near-zero overhead.

### 6.1 Priority Pipeline Lifecycle

```
========================================================================================
STEP 1: Inbound Authentication, Signature Verification & Idempotency Check
========================================================================================
  - verifyMetaWebhookSignature(req)
  - Claim wamid via idempotency cache (reject duplicate delivery)

========================================================================================
STEP 2: Contact Resolution & Conversation Thread Assignment
========================================================================================
  - findExistingContact / resolveInboundIdentity
  - reopenClosedConversation(conversation)
  - flagBroadcastReplyIfAny(contact)

========================================================================================
STEP 3: Active Typebot Session Resumption (HIGHEST INTERACTIVE PRIORITY)
========================================================================================
  - Query: SELECT * FROM typebot_sessions 
           WHERE account_id = $accountId AND contact_id = $contactId 
             AND status IN ('active', 'waiting_input') 
           LIMIT 1
  - If FOUND:
      * Execute turn via dispatchInboundToTypebot({ session, message })
      * If consumed:
          - RETURN EARLY (Suppress WACRM Flows, Automations, and AI Auto-Reply)

========================================================================================
STEP 4: Active WACRM Flow Run Resumption
========================================================================================
  - Query: loadActiveRunForContact(contactId)
  - If FOUND:
      * Advance native flow via dispatchInboundToFlows(...)
      * If consumed:
          - RETURN EARLY (Suppress Automations and AI Auto-Reply)

========================================================================================
STEP 5: New Session Trigger Evaluation (Typebot Entry vs Flow Entry)
========================================================================================
  - 5a. Check Typebot Entry Trigger:
        Match public Typebots configured for WhatsApp with start conditions / keywords.
        If MATCHED:
          * Start new session in typebot_sessions
          * Execute initial step
          * RETURN EARLY
  - 5b. Check Native Flow Entry Trigger:
        findEntryFlow(message, isFirstInboundMessage)
        If MATCHED:
          * Start native flow run
          * RETURN EARLY

========================================================================================
STEP 6: Automation Reply Waiter & Event Triggers
========================================================================================
  - resumeAwaitingReply(contactId, context)
  - runAutomationsForTrigger('new_message_received', 'keyword_match', ...)

========================================================================================
STEP 7: Central Agent Runtime / AI Auto-Reply Fallback
========================================================================================
  - If message is unconsumed plain text and AI auto-reply is enabled:
      * dispatchInboundToAiReply(conversationId)

========================================================================================
STEP 8: Public Webhook Notification
========================================================================================
  - dispatchWebhookEvent('message.received')
```

### 6.2 Early-Exit Fast Path Performance Guarantee
To prevent latency degradation on high-volume accounts that do not use Typebot:
- Check cached in-memory flag `hasTypebotsEnabled(accountId)`.
- If false, Step 3 and Step 5a are bypassed in 0 database queries.

---

## 7. Concurrency, Multi-Tenancy & Security Hardening

### 7.1 Idempotency & Duplicate Delivery Defense
Meta webhooks aggressively retry delivery upon network hiccups.
- **Guard**: Unique check against `typebot_sessions.last_inbound_message_id`.
- **Behavior**: If incoming `wamid === session.last_inbound_message_id`, immediately return `{ consumed: true, outcome: 'duplicate_inbound_ignored' }` without re-executing steps or re-sending messages.

### 7.2 Race Condition & Optimistic Concurrency Control
When a customer double-taps buttons simultaneously:
- **Locking**: Row-level versioning or atomic state transition:
  ```sql
  UPDATE typebot_sessions
  SET status = 'active',
      last_inbound_message_id = $newWamid,
      updated_at = now()
  WHERE id = $sessionId 
    AND status = 'waiting_input'
    AND account_id = $accountId;
  ```
- If rows affected == 0, the second tap collides, drops out harmlessly, and returns `duplicate_or_stale_turn`.

### 7.3 Multi-Tenant Isolation (`account_id`)
- Every query to `typebot_sessions`, `contacts`, `conversations`, and `whatsapp_config` is strictly scoped with `.eq('account_id', accountId)`.
- Webhook credentials (`access_token`, `phone_number_id`) are decrypted on-the-fly and never shared across tenants.

### 7.4 Anti-SSRF Defense on Webhook & HTTP Blocks
When Typebot flows execute HTTP Request blocks (`WebhookBlock` / `HttpFetch`):
- **Prohibited Targets**: Loopback (`127.0.0.1`, `localhost`), Link-Local (`169.254.169.254` AWS instance metadata), Private IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), and IPv6 equivalents.
- **Enforcement**: Must route exclusively through `executeSafeHttpFetch` from `src/lib/flows/safe-fetch.ts`.
- **Viewer HTTP Client Exception**: Internal communication between WACRM server and `TYPEBOT_VIEWER_URL` is performed via an isolated, server-configured client that is distinct and inaccessible to end-user script blocks.

---

## 8. Component & File Level Contracts

### 8.1 File Inventory for Wave 4

```
src/lib/typebot/
├── types.ts              // Extended with TypebotSessionState and Ingress interfaces
├── validator.ts          // Zod schemas for runtime validation
├── converter.ts          // Bidirectional flow converter (Wave 3)
├── session.ts            // Session state management, DB persistence & TTL checks
├── ingress.ts            // Webhook message normalizer and dispatch entry point
├── markdown.ts           // Slate RichText AST -> WhatsApp Markdown compiler
├── outbound.ts           // Multi-channel message dispatcher via meta-send.ts
├── viewer-client.ts      // Mode A: Typebot Viewer HTTP client
└── runtime.ts            // Mode B: High-fidelity in-process graph walker
```

### 8.2 Contract: `src/lib/typebot/session.ts`

```typescript
export async function getActiveTypebotSession(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<TypebotSessionState | null>;

export async function createTypebotSession(
  db: SupabaseClient,
  params: {
    accountId: string;
    typebotId: string;
    publicId?: string;
    contactId: string;
    conversationId: string;
    channel: TypebotChannel;
    runtimeMode: TypebotRuntimeMode;
    initialVariables?: Record<string, unknown>;
  }
): Promise<TypebotSessionState>;

export async function updateTypebotSessionState(
  db: SupabaseClient,
  sessionId: string,
  accountId: string,
  patch: Partial<TypebotSessionState>
): Promise<void>;

export async function closeTypebotSession(
  db: SupabaseClient,
  sessionId: string,
  accountId: string,
  reason: 'completed' | 'failed' | 'expired'
): Promise<void>;
```

### 8.3 Contract: `src/lib/typebot/ingress.ts`

```typescript
export interface DispatchTypebotInput {
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string;
  channel?: TypebotChannel;
  inbound: NormalizedTypebotInbound;
}

export interface DispatchTypebotResult {
  consumed: boolean;
  sessionId?: string;
  outcome: 
    | 'advanced'
    | 'waiting_input'
    | 'completed'
    | 'no_match'
    | 'duplicate_inbound_ignored'
    | 'session_expired'
    | 'error';
  error?: string;
}

export async function dispatchInboundToTypebot(
  input: DispatchTypebotInput
): Promise<DispatchTypebotResult>;
```

### 8.4 Contract: `src/lib/typebot/viewer-client.ts`

```typescript
export interface TypebotViewerConfig {
  baseUrl: string; // e.g. process.env.TYPEBOT_VIEWER_URL || 'http://localhost:8081'
  timeoutMs: number; // default: 2500ms
}

export async function startViewerChat(
  publicId: string,
  params: {
    message?: Message;
    prefilledVariables?: Record<string, unknown>;
  },
  config?: Partial<TypebotViewerConfig>
): Promise<StartChatResponse>;

export async function continueViewerChat(
  sessionId: string,
  message: Message,
  config?: Partial<TypebotViewerConfig>
): Promise<ContinueChatResponse>;
```

---

## 9. Execution Wave Breakdown & Specialist Agent Assignments

```mermaid
flowchart TD
    W4_1["Wave 4.1: Architectural Contract Sign-off (Completed)"] --> W4_2["Wave 4.2: Parallel Specialist Implementation"]
    
    W4_2 --> BE["Backend Engineer:\n1. Migration 073 (typebot_sessions)\n2. session.ts & runtime.ts\n3. viewer-client.ts with circuit breaker"]
    W4_2 --> INT["Integrations Engineer:\n1. markdown.ts (Slate -> WhatsApp)\n2. outbound.ts (Choices multiplexer)\n3. ingress.ts (Webhook normalizer)"]
    W4_2 --> ROUTE["Lead / Backend:\nIntegrate priority pipeline in\nsrc/app/api/whatsapp/webhook/route.ts"]
    W4_2 --> SEC["Security Engineer:\n1. Audit SSRF guards on HTTP blocks\n2. Verify tenant RLS on typebot_sessions\n3. Validate wamid deduplication"]
    
    BE --> W4_3["Wave 4.3: Integration Checkpoint & Co-Verification"]
    INT --> W4_3
    ROUTE --> W4_3
    SEC --> W4_3
    
    W4_3 --> QA["QA Engineer:\n1. E2E Dual-Mode execution tests\n2. RichText markdown formatting suites\n3. 1-3 buttons vs 4-10 lists boundary tests"]
    QA --> W4_4["Wave 4.4: Quality Gates (tsc, lint, test)"]
```

### Implementation Assignments:

1. **Backend Engineer (`backend-engineer`)**:
   - Write SQL migration `073_typebot_sessions.sql`.
   - Implement `src/lib/typebot/session.ts` with atomic updates and TTL expiry.
   - Implement `src/lib/typebot/viewer-client.ts` with timeout abort and circuit breaker.
   - Implement `src/lib/typebot/runtime.ts` (Mode B in-process engine fallback).

2. **Integrations Engineer (`integrations-engineer`)**:
   - Implement `src/lib/typebot/markdown.ts` compiling Slate AST to WhatsApp/Telegram Markdown.
   - Implement `src/lib/typebot/outbound.ts` managing the 1–3 buttons, 4–10 lists, >10 numbered menus multiplexer via `meta-send.ts`.
   - Implement `src/lib/typebot/ingress.ts` mapping incoming WhatsApp payloads to canonical Typebot messages.

3. **Lead Architect / Backend Engineer**:
   - Wire `dispatchInboundToTypebot` into `src/app/api/whatsapp/webhook/route.ts` at Priority Step 3 and Step 5a.
   - Ensure complete suppression of automations and AI replies when Typebot consumes the message.

4. **Security Engineer (`security-engineer`)**:
   - Audit RLS policies on `typebot_sessions`.
   - Enforce SSRF protection in Mode B HTTP requests.
   - Verify tenant credential isolation.

5. **QA & Automation Engineer (`qa-engineer`)**:
   - Unit test suite for `markdown.ts` covering bold, italic, links, lists, code, and variable replacement.
   - Integration tests verifying Mode A (Viewer) &rarr; Mode B (In-Process) automatic failover.
   - Boundary tests for interactive options: 1, 3, 4, 10, 11 choices.

---

## 10. Quality Gate & Acceptance Criteria

Automated quality gates required for Wave 4 completion:
- **TypeScript**: `npx tsc --noEmit` exits with 0 errors.
- **Linting**: `npm run lint` passes with 0 warnings/errors in `@/lib/typebot/*`.
- **Unit Test Coverage**: > 95% line coverage on `markdown.ts`, `ingress.ts`, and `session.ts`.
- **E2E Simulation**:
  - Inbound text message triggers Typebot session.
  - Interactive button click (1–3 buttons) correctly advances graph.
  - Interactive list click (4–10 rows) correctly advances graph.
  - Mode A failure immediately fails over to Mode B without dropping context.

---

**Signed-off by**: Lead Technical Architect (WACRM Core)  
**Date**: November 14, 2026  
**Status**: APPROVED & READY FOR SPECIALIST EXECUTION
