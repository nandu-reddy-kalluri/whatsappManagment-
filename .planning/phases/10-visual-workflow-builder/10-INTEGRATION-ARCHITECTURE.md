# WACRM Phase 10 — Track A: Integration Architecture
**Technical Evaluation of Integration Models, Subsystem Topology & Runtime Contracts**

---

## 1. Architectural Model Evaluation

To integrate Typebot into WACRM, three technical approaches have been evaluated:

```
Approach A: Fully Integrated Monolith (Single Next.js App)
Approach B: Isolated Subsystem (Separate Microservice & Containers)
Approach C: Hybrid Subsystem (Unified Monorepo Package / Co-located Runtime) [RECOMMENDED]
```

### 1.1 Detailed Comparative Evaluation

| Evaluation Criteria | Approach A: Integrated Monolith | Approach B: Isolated Microservices | Approach C: Hybrid Subsystem (Recommended) |
|---|---|---|---|
| **Description** | Merging Typebot source code directly into WACRM’s Next.js 16 app directory. | Running upstream Typebot Docker containers independently, communicating purely via REST/webhooks. | Integrating Typebot as internal workspace packages (`packages/typebot-builder`, `packages/typebot-engine`) sharing PostgreSQL & Auth. |
| **Compatibility** | **High friction:** Severe package dependency clashes between Next.js 16 App Router and Typebot's legacy dependencies. | **Medium:** Protocol overhead, dual-dashboard iframe navigation, and cross-origin cookie issues. | **High:** Clean package boundaries, shared TypeScript types, and seamless component embedding. |
| **Authentication & Tenancy** | Difficult: Forcing NextAuth inside Supabase Auth environment. | High complexity: Managing two independent auth systems with OAuth token syncing. | **Streamlined:** Supabase Auth issues short-lived JWTs to the Typebot builder session; tenancy mapped 1:1 (`account_id` $\leftrightarrow$ `workspaceId`). |
| **Database Architecture** | Cluttered: Blending Prisma ORM and Supabase postgREST in the same tables. | Fragmented: Two separate PostgreSQL databases with dual-write sync hazards. | **Unified PostgreSQL:** Single Supabase PostgreSQL database using a dedicated `typebot` schema or mapped relational views. |
| **AI Runtime Integration** | High: Direct function calls to `executeCentralAgentRuntime()`. | Poor: Network hops and webhook latency for every conversational AI turn. | **Optimal:** Direct in-process execution of `executeCentralAgentRuntime()` with zero network latency. |
| **Omnichannel Dispatch** | High: Direct access to WACRM channel adapters. | Poor: Typebot webhooks must bounce through external ingress routes. | **Optimal:** Unified channel router translating blocks to WhatsApp, Telegram, and Baileys payloads. |
| **Operational Simplicity** | High: Single deployment. | Low: Requires managing multiple Docker containers, Redis, and reverse proxies. | **High:** Deployable as a single unified service or serverless application on standard cloud infrastructure. |
| **Upgrade Compatibility** | Very poor: Heavy merge conflicts with upstream Typebot updates. | High: Can swap upstream container images. | **Good:** Isolated package architecture allows cherry-picking upstream updates into the Typebot workspace package. |

---

## 2. Selected Architecture: Hybrid Subsystem (Option C)

The **Hybrid Subsystem** architecture achieves the optimal balance of deep integration, performance, maintainability, and security.

### 2.1 Detailed System Interaction Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Customer as WhatsApp / Telegram Customer
    participant Gateway as WhatsApp / Telegram Webhook
    participant WACRM_Router as Channel Ingress Router
    participant Engine as @typebot.io/bot-engine
    participant CAR as Central Agent Runtime
    participant Handoff as Human Handoff Engine
    participant DB as Supabase PostgreSQL

    Customer->>Gateway: Sends Message ("Need help with invoice #104")
    Gateway->>WACRM_Router: POST /api/whatsapp/webhook
    WACRM_Router->>DB: Check Active Flow Run (flow_runs)
    Note over WACRM_Router,DB: Atomic row-lock: SELECT FOR UPDATE
    WACRM_Router->>Engine: Resume Session (runId, incomingText, vars)
    
    alt Next Step is an AI Agent Block
        Engine->>CAR: executeCentralAgentRuntime(input)
        Note over CAR: Multi-tier memory + RAG + Tool execution
        CAR-->>Engine: Returns AI Result & Extracted Data
        Engine->>DB: Save updated variables (flow_runs.vars)
    end

    alt Customer Requests Human Support
        Engine->>Handoff: transitionConversationState('waiting_for_human')
        Handoff->>DB: Update conversation status & Log timeline event
        Handoff-->>Customer: "Transferring you to an agent..."
    else Workflow Continues
        Engine-->>WACRM_Router: Step output (Message, Buttons, Media)
        WACRM_Router->>Gateway: Dispatch Outbound WhatsApp Payload
        Gateway-->>Customer: Renders Interactive Message
    end
```

---

## 3. Core Subsystem Contracts & Protocols

### 3.1 Authentication & Tenancy Bridge
When an authenticated WACRM user opens the workflow builder (`/flows/[id]/edit`):
1. **JWT Exchange:** WACRM's Next.js server route validates the user's Supabase session cookie (`@supabase/ssr`) and verifies membership via `is_account_member(accountId, 'agent')`.
2. **Session Token Generation:** WACRM issues a signed, short-lived HMAC-SHA256 session token containing:
   ```json
   {
     "sub": "user-uuid",
     "account_id": "account-uuid",
     "role": "admin",
     "exp": 1731412800
   }
   ```
3. **Typebot Context Initialization:** The Typebot builder mounts inside the page shell, reading this token. All GraphQL/REST operations from the builder carry this token in the `Authorization: Bearer <token>` header, automatically scoping all Prisma/SQL queries to `workspaceId = account_id`.

### 3.2 Database Co-Location Architecture
To avoid the complexity of dual databases, Track A utilizes **a single PostgreSQL database (Supabase)**:
- **Core WACRM Tables:** Reside in the default `public` schema (`accounts`, `contacts`, `messages`, `conversations`, `flows`, `flow_runs`).
- **Typebot Extended Tables:** Managed by Prisma in either the `public` schema or a dedicated `typebot` schema (`typebot.Typebot`, `typebot.Result`, `typebot.Log`).
- **Relational Integrity:** Foreign keys link `typebot.Typebot.workspaceId` directly to `public.accounts.id` with `ON DELETE CASCADE`.

### 3.3 The Central Agent Runtime (CAR) Block Contract
Typebot's Forge SDK is extended with a native **WACRM AI Agent Block**:
```typescript
export interface WacrmAiAgentBlockConfig {
  agentId: string;                     // Resolves to WACRM agent in `ai_agents` table
  systemPromptOverride?: string;       // Optional workflow-specific prompt
  knowledgeCollectionIds?: string[];   // RAG vector collections to query
  toolsEnabled?: string[];             // CRM tools authorized for this step
  outputVariable: string;              // Target variable for LLM response
  structuredExtractSchema?: object;    // JSON schema for entity extraction
}
```
When this block executes:
1. `packages/bot-engine` invokes the internal TypeScript function `executeCentralAgentRuntime()`.
2. CAR performs multi-tier memory loading, prompt injection sanitization, vector search in `knowledge_chunks`, and safe tool execution.
3. The LLM output is assigned to `flow_runs.vars[outputVariable]`, and execution seamlessly transitions to the next block in the group.

### 3.4 Omnichannel Ingress & Interactive Component Compiler
Typebot blocks are automatically compiled to the native protocol of the active channel:

| Typebot Input Block | WhatsApp Cloud API Protocol | Telegram Bot API Protocol | Web Chat Viewer Protocol |
|---|---|---|---|
| **Text Bubble** | Meta text message (4096 char limit) | Telegram `sendMessage` (HTML mode) | DOM chat bubble |
| **Buttons (1–3 items)** | Meta Interactive Buttons (`quick_reply`) | Telegram `InlineKeyboardMarkup` | Interactive HTML buttons |
| **Buttons (>3 items) / List** | Meta Interactive List Menu (sections & rows) | Telegram `InlineKeyboardMarkup` | Scrollable choice cards |
| **Image / Document** | Meta Media API upload with caption | Telegram `sendPhoto` / `sendDocument` | HTML media tags |
| **Input Capture** | Waits for incoming message webhook | Waits for incoming update webhook | Client socket message |

---

## 4. Scalability, Backups & Operational Health

- **Stateless Execution:** Both the WACRM Next.js frontend and the Typebot execution engine are completely stateless. Active state is persisted durably in Supabase PostgreSQL (`flow_runs.vars`).
- **Concurrency Protection:** Concurrent message ingress for the same contact is serialized using PostgreSQL row locks (`SELECT FOR UPDATE`) and partial unique index `idx_one_active_run_per_contact`, preventing dual execution races.
- **Fail-Safe Health Checks:** `/api/system/health` diagnostics are extended to monitor the Typebot engine and schema readiness alongside AI providers and database connections.

