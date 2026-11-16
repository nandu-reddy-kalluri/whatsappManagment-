# WACRM Typebot Full Integration – Wave 5 Architectural Contract & Specification
**Document ID**: ADR-TYPEBOT-WAVE-5-ADVANCED-BLOCKS-AND-HARDENING  
**Version**: 1.0.0  
**Status**: APPROVED & SIGNED-OFF  
**Lead Architect**: Lead Technical Architect (WACRM Core)  
**Target Reference**: Upstream Typebot `v3.19.1` (`packages/bot-engine`, `packages/webhook-block`, `packages/scripts`, `packages/logic`)  
**Pinned Upstream Commit**: `a4d1862cb8cbfeee40fe5ff27efbd07e57ced5a4`  
**Core Objective**: Execution of advanced computational and operational blocks (SSRF-hardened Webhooks & HTTP Fetch, isolated `node:vm` JavaScript code sandbox, atomic native CRM mutations, deterministic human handoff to Unified Inbox), accompanied by DoS rate-limiting hardening for session API routes and 100% automated quality gates.

---

## 1. Executive Summary & Architectural Scope

Building upon:
- **Wave 1**: Dockerized Multi-Service Deployment (`docker-compose.typebot.yml`, PostgreSQL 16 schema federation).
- **Wave 2**: Single Sign-On (SSO) & Shared Database Foundations (`auth.users` synchronizer, JWT exchange).
- **Wave 3**: Native Typebot Serialization & Bidirectional Schema Migration (`converter.ts`, `validator.ts`, import/export API routes).
- **Wave 4**: Omnichannel Runtime Ingress & Dual-Mode Execution Adapter (`ingress.ts`, `markdown.ts`, `outbound.ts`, `session.ts`, `viewer-client.ts`, `runtime-engine.ts`).

**Wave 5** delivers the **Advanced Blocks Execution Engine & System Hardening Layer**. It transitions the embedded runtime from conversational messaging and basic conditionals into a fully capable enterprise automation platform.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                   WACRM TYPEBOT WAVE 5 ENGINE                                    │
├──────────────────────────────┬───────────────────────────────┬───────────────────────────────────┤
│    SSRF-Hardened Webhook     │    Isolated Script Sandbox    │       Native CRM Mutations        │
│    HTTP Fetch Execution      │      (node:vm Sandbox)        │        & Human Handoff            │
├──────────────────────────────┼───────────────────────────────┼───────────────────────────────────┤
│ • Pre-flight DNS validation  │ • node:vm execution context   │ • Atomic Add/Remove Tag           │
│ • Private IP / Metadata deny │ • Strict 500ms CPU timeout    │ • Update Contact profile/attrs    │
│ • Hop-by-hop redirect check  │ • Prototype escape hardening  │ • Human handoff to Unified Inbox  │
│ • 10s ceiling / 1MB payload  │ • Whitelisted globals only    │ • Conversation state machine sync │
│ • Dot-path response mapping  │ • Memory & microtask bounds   │ • Idempotent automation triggers  │
├──────────────────────────────┴───────────────────────────────┴───────────────────────────────────┤
│                        SESSION API HARDENING & DOS RATE LIMITING                                 │
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│ • Per-Account rate limit (60 start / 120 reply / 60 stop per min) via checkRateLimit()           │
│ • Per-IP abuse barrier (100 req/min) returning RFC 6585 429 Too Many Requests                   │
│ • Strict Zod payload validation, 64KB payload ceiling, max 1 active session per contact          │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Key Deliverables:
1. **SSRF-Hardened Webhook & HTTP Fetch Engine (`src/lib/typebot/webhook-executor.ts`)**:
   - Executes Typebot `webhook` and `http_fetch` blocks with multi-layered SSRF defenses: DNS resolution inspection, private IP rejection (RFC 1918, RFC 3927 link-local/cloud metadata, RFC 1122 loopback, IPv6 unique local), hop-by-hop redirect re-evaluation, 1MB response truncation, and JSONPath/dot-path variable extraction.
2. **Secure In-Process JavaScript Sandbox (`src/lib/typebot/script-sandbox.ts`)**:
   - Executes Typebot `script` blocks inside an isolated `node:vm` context with a hard 500ms timeout ceiling, memory isolation, null-prototype context, and total blockage of host resources (`process`, `require`, `fs`, `fetch`, `Buffer`, network sockets, and constructor escapes).
3. **Native CRM Mutation & Human Handoff Blocks (`src/lib/typebot/crm-blocks.ts`)**:
   - First-class support for `add_tag`, `remove_tag`, `update_contact`, and `handoff` blocks.
   - Integrates with `src/lib/contacts/tag-events.ts` (`addContactTagAndDispatch` with `MAX_TAG_CHAIN_DEPTH`), `src/lib/contacts/tag-write.ts`, and `src/lib/inbox/handoff-state-machine.ts` (`transitionConversationState`).
   - Automatically pauses bot execution on handoff and transitions conversation to `waiting_for_human`, preventing bot echo during agent triage.
4. **Runtime Engine Integration (`src/lib/typebot/runtime-engine.ts`)**:
   - Connects webhook, script, and CRM block execution handlers into the primary `executeTypebotTurn` loop.
   - Enforces execution step budget (`MAX_STEPS_PER_TURN = 50`) and propagates variable mutations back to session state.
5. **DoS & Rate Limiting Hardening for Session Routes**:
   - Protects `POST /api/typebot/session/start`, `POST /api/typebot/session/reply`, and `POST /api/typebot/session/stop` with dual-tier rate limiting using `src/lib/rate-limit.ts`.
6. **Automated Quality Gates**:
   - 0 TypeScript errors (`tsc --noEmit`), 0 ESLint errors (`npm run lint`), 100% test pass (`npm test`), Next.js production build pass (`npm run build`).

---

## 2. Advanced Block Execution Architecture

The diagram below details the execution lifecycle when `runtime-engine.ts` encounters an advanced block:

```mermaid
flowchart TD
    StartBlock["Runtime Engine: Block Encountered"] --> CheckType{"Block Type?"}

    %% Webhook Block
    CheckType -->|"webhook" / "http_fetch"| WH_Pre["Interpolate URL, Headers, Body with Session Vars"]
    WH_Pre --> WH_SSRF{"isDeliverableUrl() Check"}
    WH_SSRF -->|"Deny: Private / Loopback / Metadata"| WH_Err["Fail Step / Set Error Var / Halt Block"]
    WH_SSRF -->|"Pass: Public Valid IP"| WH_Exec["executeSafeHttpFetch() with 10s ceiling, 1MB max body"]
    WH_Exec --> WH_Map["Extract Response Vars via Dot-Path / JSONPath"]
    WH_Map --> NextStep["Save Variables to Session & Advance Outgoing Edge"]

    %% Script Block
    CheckType -->|"script"| JS_Sanitize["Validate Code (< 64KB) & Clone Variables"]
    JS_Sanitize --> JS_VM["Create Isolated node:vm Context (Whitelisted Globals Only)"]
    JS_VM --> JS_Exec["Run Script with 500ms Timeout & Prototype Escape Trap"]
    JS_Exec -->|"Timeout (>500ms) or Error"| JS_Err["Log Sandbox Exception / Retain Prev Vars"]
    JS_Exec -->|"Success"| JS_Sync["Deep-Clone Mutated Variables to Session State"]
    JS_Sync --> NextStep

    %% CRM Blocks
    CheckType -->|"add_tag"| CRM_TagAdd["addContactTagAndDispatch() with Chain Depth Check"]
    CRM_TagAdd --> NextStep
    
    CheckType -->|"remove_tag"| CRM_TagRem["removeContactTag() Scoped to Account & Contact"]
    CRM_TagRem --> NextStep
    
    CheckType -->|"update_contact"| CRM_Contact["Update contacts row (name, email, phone, custom_attributes)"]
    CRM_Contact --> NextStep
    
    CheckType -->|"handoff"| CRM_Handoff["transitionConversationState('waiting_for_human')"]
    CRM_Handoff --> StopBot["Set session.status = 'completed' & Return isCompleted: true"]

    %% Outgoing Edge
    NextStep --> EdgeCheck{"Outgoing Edge Exists?"}
    EdgeCheck -->|"Yes"| Advance["Set currentGroupId = edge.to.groupId"]
    EdgeCheck -->|"No"| Complete["Complete Bot Turn"]
```

---

## 3. Webhook & HTTP Fetch Execution Specification

### 3.1 Upstream Schema Alignment (`WebhookBlock`)
The Typebot v6 `WebhookBlock` options conform to upstream Typebot `packages/webhook-block`:

```typescript
export interface WebhookVariableMapping {
  id: string;
  bodyPath: string;     // e.g. "data.user.id", "items[0].token", "status"
  variableId: string;   // target variable id or name in Typebot session
}

export interface WebhookHeaderItem {
  id: string;
  key: string;
  value: string;
}

export interface WebhookQueryParamItem {
  id: string;
  key: string;
  value: string;
}

export interface WebhookBlockOptions {
  url?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: WebhookHeaderItem[];
  queryParams?: WebhookQueryParamItem[];
  body?: string;
  responseVariableMapping?: WebhookVariableMapping[];
  timeoutSeconds?: number; // max capped at 10 seconds
}
```

### 3.2 Multi-Layered SSRF Protection Policy

To guarantee multi-tenant SaaS safety, all HTTP requests generated by Typebots MUST pass through the multi-layer SSRF validation pipeline:

| Layer | Threat Vector | Defense Implementation | Error / Enforcement |
|---|---|---|---|
| **Layer 1: Pre-flight DNS & IP Check** | Private network scanning, AWS/GCP metadata theft (`169.254.169.254`), container hopping. | `isDeliverableUrl(url)` resolves hostname via DNS before issuing request. Rejects all RFC 1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), RFC 3927 Link-Local (`169.254.0.0/16`), RFC 1122 Loopback (`127.0.0.0/8`, `::1`), Carrier-Grade NAT (`100.64.0.0/10`), and IPv6 Unique Local (`fc00::/7`). | Throws `SSRF blocked request to non-public destination: <url>`. Request terminated before connection. |
| **Layer 2: Protocol & Port Guard** | Protocol confusion (`file:`, `gopher:`, `ftp:`) and internal port scanning (Postgres `5432`, Redis `6379`, Docker `2375`). | URL parser enforces protocol MUST be `http:` or `https:`. Standard ports (80, 443) or high web ports (> 1024) permitted; internal infrastructure ports blocked. | Throws `Invalid or disallowed protocol/port`. |
| **Layer 3: DNS Rebinding on Redirects** | Initial lookup resolves public IP, but HTTP 302 redirects to `http://169.254.169.254/latest/meta-data`. | Manual redirect processing (`redirect: 'manual'`). Maximum 3 redirects (`MAX_HTTP_REDIRECTS = 3`). Every redirect hop location URL is recursively validated with `isDeliverableUrl()` before following. | Throws `SSRF blocked request during redirect hop`. |
| **Layer 4: Dangerous Header Stripping** | Host spoofing, auth header smuggling, internal gateway token overrides. | Disallows user-defined `Host`, `X-Forwarded-For`, `X-Real-IP`, and internal cluster headers. | Headers dropped prior to network dispatch. |
| **Layer 5: Payload & Memory Ceiling** | Memory exhaustion / DoS via infinite HTTP stream or multi-gigabyte download. | Max response size capped at 1MB (`MAX_HTTP_RESPONSE_BYTES = 1,048,576 bytes`). Response reader cancels stream if received bytes exceed 1MB. | Throws `HTTP response size exceeded 1MB limit`. |
| **Layer 6: Execution Timeout Budget** | Slowloris DoS holding connection open indefinitely. | Hard 10,000ms timeout ceiling via `AbortSignal.timeout(10000)`. | Throws `TimeoutError` after 10s. |

### 3.3 Response Extraction & Variable Mapping

Once a valid response is returned, the executor extracts data into session variables:

```typescript
/**
 * Safely extracts a value from a nested JSON structure using dot/bracket path notation.
 * Examples:
 *   "data.token" -> obj.data.token
 *   "users[0].name" or "users.0.name" -> obj.users[0].name
 *   "result.price" -> obj.result.price
 */
export function extractJsonPath(data: unknown, path: string): unknown {
  if (data === null || data === undefined || !path) return undefined;
  
  // Normalize bracket notation: users[0].id -> users.0.id
  const cleanPath = path.replace(/\[(\w+)\]/g, '.$1').replace(/^\./, '');
  const keys = cleanPath.split('.');
  
  let current: unknown = data;
  for (const key of keys) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
```

#### Mapping Behavior:
1. If the target path resolves to a primitive (`string`, `number`, `boolean`), store the raw primitive.
2. If the path resolves to an object or array, serialize as JSON string.
3. If the path is not found, set the variable to `null` (never leave uninitialized).
4. Both `varDef.name` and `varDef.id` are updated in `session.variables` for consistent downstream access.

### 3.4 Webhook Executor Contract (`src/lib/typebot/webhook-executor.ts`)

```typescript
export interface WebhookExecutionResult {
  success: boolean;
  statusCode?: number;
  statusText?: string;
  responseBody?: string;
  mutatedVariables: Record<string, unknown>;
  error?: string;
}

export async function executeWebhookBlock(
  block: WebhookBlock,
  sessionVariables: Record<string, unknown>,
  variablesList?: VariableV6[]
): Promise<WebhookExecutionResult>;
```

---

## 4. Isolated JavaScript Sandbox Specification

### 4.1 Upstream Schema Alignment (`ScriptBlock`)
In Typebot v6:
```typescript
export interface ScriptBlock {
  id: string;
  type: 'script';
  options?: {
    name?: string;
    content?: string;             // JavaScript code to execute
    isExecutedOnClient?: boolean; // When true, client executes. In omnichannel messaging, MUST execute server-side.
  };
  outgoingEdgeId?: string;
}
```

### 4.2 Threat Model & Sandboxing Architecture

Allowing users to execute arbitrary JavaScript on a multi-tenant Node.js server represents an extreme Remote Code Execution (RCE) risk if uncontained.

#### Attack Vectors & Mitigations:
1. **Process & Host Escape**:
   - Attack: `process.exit()`, `process.env`, `require('fs')`, `import('child_process')`.
   - Defense: Run code strictly inside `node:vm` with a blank/null context created via `vm.createContext()`. The host's `process`, `require`, `Buffer`, `module`, and `__dirname` are **NEVER** injected.
2. **Constructor / Prototype Escape (`Function` Constructor)**:
   - Attack: `({}).constructor.constructor("return process")()`.
   - Defense: The sandbox context prototype is isolated. Global constructor references are sanitized, and the returned script result is cloned across the boundary using JSON/structured serialization, preventing leaking references to host objects.
3. **Infinite Loops & CPU Starvation**:
   - Attack: `while(true) {}`, `for(;;){}`, recursive factorial, catastrophic regex.
   - Defense: Hard execution timeout enforced by `vm.Script.runInContext(context, { timeout: 500, breakOnSigint: true })`. If execution exceeds 500ms, the VM aborts immediately with `ERR_SCRIPT_EXECUTION_TIMEOUT`.
4. **Memory Starvation**:
   - Attack: `const arr = []; while(true) arr.push(new Array(1e6));`.
   - Defense: Maximum script code length capped at 64KB (65,536 characters). Variable values passed into the VM are deep-cloned.
5. **Async / Microtask Starvation**:
   - Attack: Endless promise chains `function p() { Promise.resolve().then(p); } p();`.
   - Defense: Typebot script blocks in WACRM are strictly synchronous computational expressions. Promises and asynchronous code blocks are prevented by evaluating within a synchronous wrapper.

### 4.3 Sandbox Execution Environment

#### Whitelisted Globals in Sandbox Context:
- Primitive Constructors: `Object`, `Array`, `String`, `Number`, `Boolean`, `Date`, `RegExp`
- Utilities: `Math`, `JSON`, `parseInt`, `parseFloat`, `isNaN`, `isFinite`, `encodeURIComponent`, `decodeURIComponent`
- Scope Variables: `variables` (plain object mapping variable names to their values)

#### Explicitly Prohibited Globals:
- `process`, `global`, `globalThis`, `root`
- `require`, `module`, `exports`, `import`
- `Buffer`, `Uint8Array`, `ArrayBuffer`
- `fetch`, `XMLHttpRequest`, `WebSocket`
- `setTimeout`, `setInterval`, `setImmediate`, `clearTimeout`
- `eval`, `Function` (override to throw forbidden)

### 4.4 Script Sandbox Implementation Pattern (`src/lib/typebot/script-sandbox.ts`)

```typescript
import vm from 'node:vm';

export interface ScriptExecutionResult {
  success: boolean;
  mutatedVariables: Record<string, unknown>;
  returnValue?: unknown;
  executionTimeMs: number;
  error?: string;
}

const MAX_SCRIPT_LENGTH = 65536; // 64KB
const SCRIPT_TIMEOUT_MS = 500;   // 500ms hard ceiling

export function executeScriptBlock(
  code: string,
  variables: Record<string, unknown>
): ScriptExecutionResult {
  if (!code || typeof code !== 'string') {
    return { success: true, mutatedVariables: {}, executionTimeMs: 0 };
  }

  if (code.length > MAX_SCRIPT_LENGTH) {
    return {
      success: false,
      mutatedVariables: {},
      executionTimeMs: 0,
      error: `Script length exceeds maximum allowed limit (${MAX_SCRIPT_LENGTH} chars)`,
    };
  }

  const startTime = Date.now();
  
  // Deep clone variables into sandbox to prevent host pollution
  const sandboxVariables = JSON.parse(JSON.stringify(variables));

  // Construct secure, null-prototype sandbox
  const sandbox: Record<string, unknown> = Object.create(null);
  
  // Whitelist safe built-ins
  sandbox.Math = Math;
  sandbox.Date = Date;
  sandbox.JSON = JSON;
  sandbox.Number = Number;
  sandbox.String = String;
  sandbox.Boolean = Boolean;
  sandbox.Array = Array;
  sandbox.Object = Object;
  sandbox.RegExp = RegExp;
  sandbox.parseInt = parseInt;
  sandbox.parseFloat = parseFloat;
  sandbox.isNaN = isNaN;
  sandbox.isFinite = isFinite;
  sandbox.encodeURIComponent = encodeURIComponent;
  sandbox.decodeURIComponent = decodeURIComponent;

  // Variables store exposed to the script
  sandbox.variables = sandboxVariables;

  // Mask dangerous globals
  sandbox.process = undefined;
  sandbox.require = undefined;
  sandbox.fetch = undefined;
  sandbox.Buffer = undefined;
  sandbox.global = undefined;
  sandbox.globalThis = sandbox;

  try {
    const context = vm.createContext(sandbox);

    // Wrap user script in an immediately invoked function expression (IIFE)
    const wrappedCode = `
      (function() {
        "use strict";
        ${code}
      })();
    `;

    const script = new vm.Script(wrappedCode, {
      filename: 'typebot-script.vm',
    });

    const returnValue = script.runInContext(context, {
      timeout: SCRIPT_TIMEOUT_MS,
      displayErrors: true,
      breakOnSigint: true,
    });

    const executionTimeMs = Date.now() - startTime;

    // Deep clone modified variables out of sandbox
    const mutatedVariables = JSON.parse(JSON.stringify(sandbox.variables || {}));

    return {
      success: true,
      mutatedVariables,
      returnValue: returnValue !== undefined ? JSON.parse(JSON.stringify(returnValue)) : undefined,
      executionTimeMs,
    };
  } catch (err: unknown) {
    const executionTimeMs = Date.now() - startTime;
    const errorMessage = err instanceof Error ? err.message : String(err);

    return {
      success: false,
      mutatedVariables: {},
      executionTimeMs,
      error: errorMessage.includes('timed out')
        ? `Script execution timed out after ${SCRIPT_TIMEOUT_MS}ms`
        : `Script execution error: ${errorMessage}`,
    };
  }
}
```

---

## 5. Native CRM Mutation & Human Handoff Blocks

To provide frictionless interoperability between Typebot and WACRM's core platform, Wave 5 introduces first-class execution contracts for native CRM operations.

### 5.1 CRM Block Types Definition (`src/lib/typebot/crm-types.ts`)

```typescript
export interface AddTagBlock {
  id: string;
  type: 'add_tag';
  options: {
    tagId?: string;          // Tag UUID
    tagName?: string;        // Human-readable tag name (auto-resolved or created)
  };
  outgoingEdgeId?: string;
}

export interface RemoveTagBlock {
  id: string;
  type: 'remove_tag';
  options: {
    tagId?: string;          // Tag UUID
    tagName?: string;        // Human-readable tag name to match
  };
  outgoingEdgeId?: string;
}

export interface UpdateContactBlock {
  id: string;
  type: 'update_contact';
  options: {
    field: 'name' | 'email' | 'phone' | 'custom_attribute';
    value: string;           // Supports {{variables}}
    customAttributeKey?: string; // If field === 'custom_attribute'
  };
  outgoingEdgeId?: string;
}

export interface HandoffBlock {
  id: string;
  type: 'handoff';
  options: {
    note?: string;           // Triage note left for the human agent
    assignToAgentId?: string; // Optional user UUID of specific assigned agent
  };
  outgoingEdgeId?: string;
}

export type CrmBlockV6 = AddTagBlock | RemoveTagBlock | UpdateContactBlock | HandoffBlock;
```

### 5.2 CRM Block Execution Engine (`src/lib/typebot/crm-blocks.ts`)

```typescript
export interface ExecuteCrmBlockParams {
  db: SupabaseClient;
  accountId: string;
  contactId: string;
  conversationId: string;
  block: CrmBlockV6;
  variables: Record<string, unknown>;
  typebotName?: string;
}

export interface CrmBlockExecutionResult {
  success: boolean;
  handoffTriggered?: boolean;
  error?: string;
}
```

#### Detailed Handler Behaviors:

#### 1. Add Tag (`add_tag`):
- **Target Logic**:
  - If `tagId` provided: verify tag belongs to `accountId`.
  - If `tagName` provided: query `tags` where `account_id = $accountId AND name = $tagName`. If not found, insert new tag into `tags`.
  - Call `addContactTagAndDispatch(db, { accountId, contactId, tagId })` from `src/lib/contacts/tag-events.ts`.
  - Automatically respects `MAX_TAG_CHAIN_DEPTH = 3` to prevent recursive automation storms.
  - Idempotent: If join already exists, no duplicate error is thrown.

#### 2. Remove Tag (`remove_tag`):
- **Target Logic**:
  - Resolves `tagId` (or looks up `tagId` by `tagName`).
  - Calls `removeContactTag(db, { accountId, contactId, tagId })` from `src/lib/contacts/tag-write.ts`.
  - Idempotent: If tag wasn't present, operation completes smoothly with zero errors.

#### 3. Update Contact Field (`update_contact`):
- **Target Logic**:
  - Interpolates `value` using `interpolateTypebotVariables(value, variables)`.
  - If updating standard field (`name`, `email`, `phone`):
    ```sql
    UPDATE contacts
    SET <field> = $value, updated_at = now()
    WHERE id = $contactId AND account_id = $accountId;
    ```
  - If updating `custom_attribute`:
    ```sql
    UPDATE contacts
    SET custom_attributes = coalesce(custom_attributes, '{}'::jsonb) || jsonb_build_object($customAttributeKey, $value),
        updated_at = now()
    WHERE id = $contactId AND account_id = $accountId;
    ```
  - Mirror update into `session.variables` so downstream bot steps see the updated contact profile immediately.

#### 4. Human Handoff (`handoff`):
- **Target Logic**:
  - Calls `transitionConversationState` from `src/lib/inbox/handoff-state-machine.ts`:
    ```typescript
    await transitionConversationState({
      supabase: db,
      accountId,
      conversationId,
      targetState: 'waiting_for_human',
      actorType: 'bot',
      actorName: typebotName || 'Typebot Engine',
      assignedAgentId: block.options?.assignToAgentId,
      reason: block.options?.note || 'Typebot triggered human handoff',
    });
    ```
  - Sets `conversations.ai_autoreply_disabled = true`.
  - Lifecycle termination: Sets `session.status = 'completed'` and returns `{ handoffTriggered: true }`.
  - Inbound webhook suppresses further bot turns for this conversation until an agent resolves or explicitly re-enables AI.

---

## 6. Runtime Engine Integration (`src/lib/typebot/runtime-engine.ts`)

In `runtime-engine.ts`, `executeTypebotTurn` is expanded to process the new block families during its group traversal:

```typescript
export interface ExecuteTypebotParams {
  typebot: TypebotV6;
  sessionState: TypebotSessionState;
  inputMessage?: NormalizedTypebotInbound;
  db?: SupabaseClient;              // Injected for CRM blocks
}
```

### Execution Loop Extensions:

```typescript
// Inside while (currentGroupId && stepsTaken < MAX_STEPS_PER_TURN)

} else if (block.type === 'webhook' || block.type === 'http_fetch') {
  const whBlock = block as unknown as WebhookBlock;
  const whResult = await executeWebhookBlock(whBlock, session.variables, typebot.variables);
  if (whResult.success && whResult.mutatedVariables) {
    Object.assign(session.variables, whResult.mutatedVariables);
  }
} else if (block.type === 'script') {
  const scriptBlock = block as unknown as ScriptBlock;
  const code = scriptBlock.options?.content || '';
  const scriptResult = executeScriptBlock(code, session.variables);
  if (scriptResult.success && scriptResult.mutatedVariables) {
    Object.assign(session.variables, scriptResult.mutatedVariables);
  }
} else if (
  block.type === 'add_tag' ||
  block.type === 'remove_tag' ||
  block.type === 'update_contact' ||
  block.type === 'handoff'
) {
  if (params.db) {
    const crmResult = await executeCrmBlock({
      db: params.db,
      accountId: session.accountId,
      contactId: session.contactId,
      conversationId: session.conversationId,
      block: block as unknown as CrmBlockV6,
      variables: session.variables,
      typebotName: typebot.name,
    });

    if (crmResult.handoffTriggered) {
      session.status = 'completed';
      return {
        sessionId: session.id,
        messages,
        input: null,
        newSessionState: session,
        isCompleted: true,
      };
    }
  }
}
```

---

## 7. DoS & Rate Limiting Hardening for Session Routes

The endpoints `/api/typebot/session/start`, `/api/typebot/session/reply`, and `/api/typebot/session/stop` are entry points for programmatic and interactive bot execution. Without hardening, they represent an attack surface for connection exhaustion, WhatsApp message quota depletion, and CPU exhaustion.

### 7.1 Multi-Tier Rate Limiting Architecture

Leveraging `checkRateLimit` from `src/lib/rate-limit.ts`:

```
Incoming Request
      │
      ▼
[Tier 1: IP Rate Limiter]  ──> (Exceeded > 100 req/min) ──> 429 Too Many Requests (Global Abuse)
      │
      ▼ (Pass)
[Authentication & Tenant Resolution (requireRole('agent'))]
      │
      ▼
[Tier 2: Tenant Rate Limiter]
      ├── /session/start: 60 req/min per accountId
      ├── /session/reply: 120 req/min per accountId
      └── /session/stop:  60 req/min per accountId
      │
      ▼ (Pass)
[Payload Validation & Concurrency Check]
      │
      ▼
[Execute Session Action]
```

### 7.2 Rate Limit Configuration Table

| Route | Key Pattern | Limit | Window | Purpose |
|---|---|---|---|---|
| `POST /api/typebot/session/*` | `ip:${clientIp}:typebot` | 100 req | 60,000ms (1 min) | Prevents unauthenticated flood & IP-level DDoS |
| `POST /api/typebot/session/start` | `tb:start:${accountId}` | 60 req | 60,000ms (1 min) | Guards against runaway session creation loops |
| `POST /api/typebot/session/reply` | `tb:reply:${accountId}` | 120 req | 60,000ms (1 min) | Accommodates fast human replies while blocking bot spam |
| `POST /api/typebot/session/stop` | `tb:stop:${accountId}` | 60 req | 60,000ms (1 min) | Prevents denial-of-service cancellation spam |

### 7.3 Payload Size & Validation Constraints

1. **Payload Size Guard**:
   - Check `request.headers.get('content-length')`. If > 65,536 bytes (64KB), immediately reject with `413 Payload Too Large`.
2. **Schema Validation**:
   - Every route MUST parse and validate incoming body with Zod schemas:
     - `startSessionSchema`: `{ flowId: z.string().min(1), contactId: z.string().uuid(), conversationId: z.string().uuid().optional(), channel: z.enum(['whatsapp', 'telegram', 'baileys']).optional(), variables: z.record(z.unknown()).optional(), forceRestart: z.boolean().optional() }`
     - `replySessionSchema`: `{ sessionId: z.string().uuid(), text: z.string().max(4096).optional(), replyId: z.string().max(256).optional(), replyTitle: z.string().max(256).optional() }`
     - `stopSessionSchema`: `{ sessionId: z.string().uuid(), reason: z.enum(['cancelled', 'completed']).optional() }`
3. **Concurrency Guard**:
   - Only 1 active/waiting session per contact (enforced by DB unique index `idx_one_active_typebot_session_per_contact`).
   - If an active session already exists and `forceRestart !== true`, return `409 Conflict`.

---

## 8. File Inventory & Boundary Contracts

### 8.1 Files to Create or Extend

```
src/lib/typebot/
├── webhook-executor.ts        [NEW] Webhook block executor with SSRF validation & JSONPath mapping
├── webhook-executor.test.ts   [NEW] Unit tests covering SSRF denial, redirects, & dot-path parsing
├── script-sandbox.ts          [NEW] Isolated node:vm script sandbox with 500ms timeout
├── script-sandbox.test.ts     [NEW] Unit tests covering timeout, prototype escape, & variable math
├── crm-blocks.ts              [NEW] Native CRM handlers: add_tag, remove_tag, update_contact, handoff
├── crm-blocks.test.ts         [NEW] Unit tests for CRM mutations and human handoff state machine
├── runtime-engine.ts          [UPDATE] Wire advanced blocks into executeTypebotTurn loop
├── runtime-engine.test.ts     [UPDATE] Augmented tests covering advanced block execution turns
├── types.ts                   [UPDATE] Ensure CRM and Webhook block definitions match upstream v6
└── runtime-types.ts           [UPDATE] Types for Webhook, Script, and CRM execution outcomes

src/app/api/typebot/session/
├── start/route.ts             [UPDATE] Add checkRateLimit, payload size guard, and Zod validation
├── reply/route.ts             [UPDATE] Add checkRateLimit, payload size guard, and Zod validation
├── stop/route.ts              [UPDATE] Add checkRateLimit, payload size guard, and Zod validation
└── routes.test.ts             [UPDATE] Augmented tests asserting 429 responses and size rejections
```

---

## 9. Specialist Agent Assignments & Execution Plan

```mermaid
flowchart TD
    W5_1["Wave 5.1: Architectural Contract Sign-off (COMPLETED)"] --> W5_2["Wave 5.2: Parallel Specialist Execution"]

    W5_2 --> SEC["Security Engineer:\n1. Implement script-sandbox.ts (node:vm, 500ms timeout, prototype trap)\n2. Implement webhook-executor.ts (SSRF preflight, 1MB limit, redirect recheck)\n3. Write script-sandbox.test.ts and webhook-executor.test.ts"]

    W5_2 --> BE["Backend Engineer:\n1. Implement crm-blocks.ts (add/remove tag, update contact, handoff)\n2. Update runtime-engine.ts to execute advanced blocks\n3. Harden /api/typebot/session/* with checkRateLimit and 64KB guards"]

    W5_2 --> INT["Integrations Engineer:\n1. Update types.ts & runtime-types.ts for CRM and Webhook schemas\n2. Update converter.ts bidirectional mappings for CRM/Webhook blocks\n3. Update validator.ts for advanced block schemas"]

    SEC --> W5_3["Wave 5.3: Integration Checkpoint & Co-Verification"]
    BE --> W5_3
    INT --> W5_3

    W5_3 --> QA["QA & Automation Engineer:\n1. End-to-End integration test suite across all advanced blocks\n2. SSRF attack vector verification suite (AWS metadata, localhost, loopbacks)\n3. Script timeout verification suite (while true, constructor escape)\n4. Rate limit 429 verification suite"]

    QA --> W5_4["Wave 5.4: Automated Quality Gates (tsc, lint, test, build)"]
```

### Detailed Agent Responsibilities:

1. **Security Engineer (`security-engineer`)**:
   - Implement `src/lib/typebot/script-sandbox.ts` utilizing `node:vm`. Verify `timeout: 500` cleanly interrupts runaway loops and constructor attacks fail.
   - Implement `src/lib/typebot/webhook-executor.ts` wrapping `isDeliverableUrl` and `executeSafeHttpFetch`.
   - Author comprehensive security test suites `script-sandbox.test.ts` and `webhook-executor.test.ts`.

2. **Backend Engineer (`backend-engineer`)**:
   - Implement `src/lib/typebot/crm-blocks.ts` integrating with `tag-events.ts`, `tag-write.ts`, and `handoff-state-machine.ts`.
   - Update `src/lib/typebot/runtime-engine.ts` to execute webhook, script, and CRM blocks seamlessly.
   - Harden `src/app/api/typebot/session/start/route.ts`, `reply/route.ts`, and `stop/route.ts` with `checkRateLimit`, payload size checks, and Zod validation.

3. **Integrations Engineer (`integrations-engineer`)**:
   - Extend `src/lib/typebot/types.ts` and `src/lib/typebot/runtime-types.ts` to maintain 100% fidelity with upstream Typebot v3.19.1.
   - Ensure `src/lib/typebot/converter.ts` correctly maps between WACRM native flows and Typebot CRM/Webhook blocks.

4. **QA & Automation Engineer (`qa-engineer`)**:
   - Deliver end-to-end integration tests asserting that Typebot workflows executing webhooks, running custom script logic, applying tags, and triggering handoff succeed across all edge cases.

---

## 10. Quality Gates & Acceptance Criteria

Completion of Wave 5 is strictly gated by the following automated verification criteria:

| Gate | Verification Command | Acceptance Standard |
|---|---|---|
| **TypeScript Compilation** | `npx tsc --noEmit` | **0 errors**. Strict mode compliance across all Typebot modules. |
| **ESLint Static Analysis** | `npm run lint` | **0 errors, 0 warnings** in `src/lib/typebot/*` and `src/app/api/typebot/*`. |
| **Vitest Test Suite** | `npm test -- src/lib/typebot/ src/app/api/typebot/` | **100% pass rate** across all new and existing tests. |
| **Production Build** | `npm run build` | Next.js production build exits with code `0`. |
| **SSRF Security Test** | `npm test -- src/lib/typebot/webhook-executor.test.ts` | 100% rejection of loopback (`127.0.0.1`), metadata (`169.254.169.254`), private RFC 1918, and redirect rebinding. |
| **Sandbox Security Test** | `npm test -- src/lib/typebot/script-sandbox.test.ts` | 100% interruption of `while(true)` within 500ms; 100% rejection of `process.exit` and constructor escapes. |
| **Rate Limit Test** | `npm test -- src/app/api/typebot/session/routes.test.ts` | Asserts HTTP 429 on exceeding rate limits and HTTP 413 on oversized payloads. |

---

**Signed-off by**: Lead Technical Architect (WACRM Core)  
**Date**: November 14, 2026  
**Status**: APPROVED & READY FOR SPECIALIST IMPLEMENTATION (Wave 5.2)
