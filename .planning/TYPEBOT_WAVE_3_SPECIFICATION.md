# WACRM Typebot Full Integration – Wave 3 Architectural Contract & Specification
**Document ID**: ADR-TYPEBOT-WAVE-3-SERIALIZATION  
**Version**: 1.0.0  
**Status**: APPROVED & SIGNED-OFF  
**Lead Architect**: Lead Technical Architect (WACRM Core)  
**Target Reference**: Typebot Upstream `v3.19.1` (`packages/typebot`, `packages/blocks-*`, `packages/schemas`)  
**Core Objective**: Native Typebot Serialization & Bidirectional Migration Layer between WACRM Flows and Typebot v6 Schemas.

---

## 1. Executive Summary & Architectural Scope

Wave 3 bridges the visual workflows of WACRM (`src/lib/flows/types.ts`) and upstream Typebot v3.19.1 (`typebotV6Schema`) with zero structural drift, absolute schema fidelity, lossless variable propagation, and strict multi-tenant isolation (`account_id`).

### Key Deliverables:
1. **Type Definition Layer (`src/lib/typebot/types.ts`)**: Pure TypeScript contracts mirroring Typebot v3.19.1 v6 schema definitions.
2. **Validator Layer (`src/lib/typebot/validator.ts`)**: Zod-based runtime schema validation ensuring valid Typebot v6 export/import structures.
3. **Bidirectional Converter Layer (`src/lib/typebot/converter.ts`)**: 
   - Forward: `convertWacrmFlowToTypebot(flow, nodes) -> TypebotV6`
   - Reverse: `convertTypebotToWacrmFlow(typebot, options) -> { flow, nodes }`
4. **API Endpoints**:
   - `POST /api/typebot/migrate`: Ephemeral conversion and schema validation with statistical summary.
   - `GET /api/typebot/export`: Single-flow download/stream as `.typebot.json`.
   - `POST /api/typebot/export`: In-memory conversion of caller-provided flow and nodes.
   - `POST /api/typebot/import`: Validated persistence of Typebot v6 into WACRM `flows` and `flow_nodes`.
5. **Frontend Hub (`src/components/flows/typebot-migration-dialog.tsx`)**: Modal dialog with dual tabs for export/inspect and import/upload, with direct links to the embedded Typebot Studio.

---

## 2. Upstream Typebot v3.19.1 Schema Alignment Audit

From inspecting upstream `C:\Users\nandu\Desktop\typebot` (pinned release `v3.19.1`), the canonical schema hierarchy is:

```
typebotV6Schema
├── version: "6" | "6.1"
├── id: string (cuid / uuid)
├── name: string
├── events: [startEventSchema, ...draggableEventSchema[]]
│   └── startEventSchema: { id, type: "start", outgoingEdgeId?, graphCoordinates: { x, y } }
├── groups: groupV6Schema[]
│   └── groupV6Schema: { id, title, graphCoordinates: { x, y }, blocks: blockSchemaV6[] }
├── edges: edgeSchema[]
│   └── edgeSchema: {
│         id,
│         from: { blockId, itemId?, pathId? } | { eventId },
│         to: { groupId, blockId? }
│       }
├── variables: variableSchema[]
│   └── variableSchema: { id, name, value?, isSessionVariable? }
├── theme: themeSchema (default {})
└── settings: settingsSchema (default {})
```

### Upstream Type Literals (`BlockType` and `LogicBlockType`):
- Text Bubble: `type: "text"`
- Image Bubble: `type: "image"`
- Video Bubble: `type: "video"`
- Audio Bubble: `type: "audio"`
- Embed Bubble: `type: "embed"`
- Choice Input: `type: "choice input"` (with `items: buttonItemSchemas.v6[]`)
- Text Input: `type: "text input"` (with `options.variableId`)
- Condition Logic: `type: "Condition"` (case-sensitive literal per `LogicBlockType.CONDITION`)
- Set Variable Logic: `type: "Set variable"` (case-sensitive literal per `LogicBlockType.SET_VARIABLE`)
- Wait Logic: `type: "Wait"` (case-sensitive literal per `LogicBlockType.WAIT`, `secondsToWaitFor: string`)
- Webhook / HTTP Integration: `type: "Webhook"` (per `IntegrationBlockType.HTTP_REQUEST`) or `type: "webhook"`
- Jump Logic: `type: "Jump"` (no `outgoingEdgeId`)

---

## 3. Detailed Bidirectional Node Mapping Specification

| WACRM Node (`FlowNodeType`) | Upstream Typebot v6 Element | Upstream Type Discriminator | Configuration & Edge Mapping Rules | Reverse Mapping Strategy (Typebot → WACRM) |
|---|---|---|---|---|
| `start` | `StartEvent` + Edge to first Group | `type: "start"` in `events[0]` | `start.config.next_node_key` maps to `Edge.to.groupId`. Start event coordinates set from `start` node `(position_x, position_y)`. | `events[0].id` outgoing edge determines WACRM `entry_node_id` and `start` node `next_node_key`. |
| `send_message` | Group with `TextBubbleBlock` | `type: "text"` | `cfg.text` maps to `content.richText` (Slate paragraphs) and `content.plainText`. Outgoing edge from `blockId` to `next_node_key`. | `content.plainText` or extracted `richText` text becomes `SendMessageNodeConfig.text`. Outgoing edge becomes `next_node_key`. |
| `send_media` (`image` / `video` / `document` / `audio`) | Group with Bubble Block (`image`, `video`, `audio`, `embed`) | `type: "image"` \| `"video"` \| `"audio"` \| `"embed"` | `media_url` maps to `content.url`. Document maps to `embed`. If `caption` is present, prepend/append text bubble block. Outgoing edge from `blockId` to `next_node_key`. | First media block maps to `send_media`. Type determines `media_type` (`video`, `audio`, `image`, `document`). Caption pulled from adjacent text block. |
| `send_buttons` | Group with `ChoiceInputBlock` | `type: "choice input"` | Button list maps to `items: [{ id, content: title, outgoingEdgeId }]`. Each button has an Edge with `from: { blockId, itemId }` and `to: { groupId: btn.next_node_key }`. | `items` map to `buttons: [{ reply_id: item.id, title: item.content, next_node_key }]`. Prompt text extracted from preceding text bubble. |
| `send_list` | Group with `ChoiceInputBlock` | `type: "choice input"` | Sections flatted into `items`. `cfg.button_label` maps to `options.buttonLabel`. Items hold outgoing edges from `{ blockId, itemId }` to row's `next_node_key`. | Mapped to `send_list` if `options.buttonLabel` is present or item count > 3; otherwise mapped to `send_buttons`. |
| `collect_input` | Group with `TextInputBlock` | `type: "text input"` | Variable registered in `typebot.variables` (`var_key`). `options.variableId` binds to variable ID. Outgoing edge from `blockId` to `next_node_key`. Optional prompt text placed in preceding text block. | Preceding text bubble is `prompt_text`. Variable ID resolved to variable name in `typebot.variables` -> `var_key`. Outgoing edge -> `next_node_key`. |
| `condition` | Group with `ConditionBlock` | `type: "Condition"` | Variable registered for `subject_key`. Item has comparisons matching operators (`Equal to`, `Contains`, `Is set`, `Is empty`, etc.). Item has `outgoingEdgeId` (TRUE branch). Block has `outgoingEdgeId` (FALSE branch). | Item comparisons map to rules. TRUE edge from item -> `true_next`. FALSE edge from block -> `false_next`. |
| `set_tag` | Group with `SetVariableBlock` | `type: "Set variable"` | Registers variable `tag_{tag_id}`. `options.type = "Custom"`, `expressionToEvaluate = "add"` or `"remove"` (`"true"` / `"false"`). Outgoing edge to `next_node_key`. | Detected if variable name starts with `tag_` or expression is add/remove. Maps to `SetTagNodeConfig`. |
| `handoff` | Group with `SetVariableBlock` | `type: "Set variable"` | Registers variable `_handoff`. Expression holds `{ handoff: true, note, assign_to }`. | Detected if variable is `_handoff` or block name is Handoff. Maps to `HandoffNodeConfig`. |
| `ai_agent` | Group with `WebhookBlock` or `OpenAIBlock` | `type: "Webhook"` or `"OpenAI"` | Webhook configured to invoke internal agent endpoint `/api/ai/agent/execute` with agent parameters, response mapped to `output_var`. | Mapped to `AiAgentNodeConfig` with prompt and `output_var`. |
| `http_fetch` | Group with `WebhookBlock` | `type: "Webhook"` | `url`, `method`, `headers`, `body` mapped to `options.webhook`. Response variable mapped to `output_var`. Outgoing edge to `next_node_key`. | Mapped to `HttpFetchNodeConfig`. Url, method, headers, output variable mapped back. |
| `wait` | Group with `WaitBlock` | `type: "Wait"` | `delay_seconds` serialized as string `options.secondsToWaitFor`. Outgoing edge to `next_node_key`. | Mapped to `WaitNodeConfig` with parsed `delay_seconds`. |
| `group` | Group with multiple blocks | `groupV6Schema` | Blocks inside WACRM `group` serialized as sequential blocks within the single Typebot `GroupV6`. Final block holds edge to `next_node_key`. | Retained as `GroupNodeConfig` with blocks list if group has multiple blocks. |

---

## 4. Architectural Contracts for Core Files

### 4.1. Contract: `src/lib/typebot/types.ts`
- **Purpose**: Defines pure Typebot v6 interfaces aligned with `@typebot.io/*` packages.
- **Invariants**:
  - `RichTextContent` must support Slate AST leaf structure:
    ```ts
    export interface SlateLeaf {
      text: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
    }
    export interface SlateElement {
      type?: string;
      children: Array<SlateLeaf | SlateElement>;
      url?: string;
    }
    export type RichTextContent = Array<SlateElement>;
    ```
  - `BlockV6` union must accommodate all bubble types (`ImageBubbleBlock`, `VideoBubbleBlock`, `AudioBubbleBlock`, `EmbedBubbleBlock`), logic blocks, inputs, integrations, and generic fallback blocks.
  - Blocks with outgoing edges must define optional `outgoingEdgeId?: string`. `JumpBlock` must NOT define `outgoingEdgeId`.

### 4.2. Contract: `src/lib/typebot/validator.ts`
- **Purpose**: Validates arbitrary JSON against Typebot v6 specification before import or after export.
- **Invariants**:
  - Replaces fragile type namespace references (`z.SafeParseReturnType`) with robust standard Zod helper types:
    ```ts
    export type TypebotParseResult = z.SafeParseReturnType<unknown, TypebotV6>;
    ```
  - Strongly typed error mapper:
    ```ts
    (i: z.ZodIssue) => `${i.path.join('.')}: ${i.message}`
    ```
  - Must accept both naked `TypebotV6` objects and wrapped `{ typebot: TypebotV6 }` bundles.

### 4.3. Contract: `src/lib/typebot/converter.ts`
- **Purpose**: Pure deterministic conversion between WACRM relational flow records and Typebot v6 graphs.
- **Invariants**:
  - Deterministic ID generator (`generateTypebotId`).
  - `toRichText(text)` creates compliant Slate paragraph objects.
  - `fromRichText(richText)` recursively extracts text from Slate elements without throwing or dropping characters.
  - Multi-media discriminator handling:
    ```ts
    if (cfg.media_type === 'video') {
      // VideoBubbleBlock
    } else if (cfg.media_type === 'document') {
      // EmbedBubbleBlock
    } else {
      // ImageBubbleBlock
    }
    ```
  - Edge indexing: Edges mapped by `fromKey = edge.from.itemId ? `${edge.from.blockId}:${edge.from.itemId}` : edge.from.blockId`.

### 4.4. Contract: API Routes (`migrate`, `export`, `import`)
- **`POST /api/typebot/migrate`**:
  - Auth: `requireRole('agent')`.
  - Body: `{ flowId: string }` OR `{ flow: FlowRow, nodes: FlowNodeRow[] }`.
  - Tenancy Check: Reject with `403 Forbidden` if `body.flow.account_id && body.flow.account_id !== accountId`.
  - Response: `{ ok: true, typebot: TypebotV6, stats: { groupCount, blockCount, edgeCount, variableCount } }`.
  - Status Codes: `200 OK`, `400 Bad Request`, `403 Forbidden`, `404 Not Found`, `422 Unprocessable Entity` (Schema mismatch), `500 Internal Error`.
- **`GET /api/typebot/export` & `POST /api/typebot/export`**:
  - Auth: `requireRole('agent')`.
  - Enforces `account_id` in `.eq('account_id', accountId)`.
  - Query param `download=true` returns `Content-Disposition: attachment; filename="<name>.typebot.json"`.
- **`POST /api/typebot/import`**:
  - Auth: `requireRole('agent')`.
  - Validates payload with `assertValidTypebotV6`.
  - Overwrites any uploaded `account_id` or `user_id` with authenticated session values (`accountId`, `userId`).
  - Atomic database insertion: Creates `flows` row first, then inserts all `flow_nodes` rows linked to the created `flow.id`.

### 4.5. Contract: `src/components/flows/typebot-migration-dialog.tsx`
- **Purpose**: Interactive UI component for workflow migration.
- **Invariants**:
  - Must import `Input` from `@/components/ui/input`.
  - `Select` handler must accept `string | null` and convert safely: `(val) => setSelectedFlowId(val || '')`.
  - Surface accurate conversion statistics: Groups, Blocks, Edges, Variables.
  - Provide direct navigation pill/button to local Typebot Studio at `http://localhost:8080`.

---

## 5. Security & Multi-Tenant Isolation Constraints

1. **Strict Tenancy (`account_id`)**:
   - Every read and write to `flows` and `flow_nodes` MUST include `.eq('account_id', accountId)`.
   - Never trust tenant identifiers present inside uploaded Typebot JSON files. The imported flow's `account_id` is derived exclusively from the verified Supabase auth context.
2. **SSRF Hardening**:
   - Webhook and HTTP fetch blocks converted from external Typebot flows must validate URLs against private IP ranges (`127.0.0.1`, `10.0.0.0/8`, `169.254.169.254`, `192.168.0.0/16`) via `src/lib/webhooks/ssrf.ts` before execution.
3. **Zero Git Mutations & Immutability**:
   - Wave 3 preserves all existing database migration contracts (010, 017, 068).
   - No schema rollbacks or unversioned mutations.

---

## 6. Execution Wave Breakdown & Specialist Agent Assignments

```mermaid
flowchart TD
    W3_1["Wave 3.1: Lead Architect Contract Sign-off (Completed)"] --> W3_2["Wave 3.2: Parallel Implementation"]
    W3_2 --> BE["Backend Engineer:\nFix validator.ts, converter.ts,\nand audit API routes"]
    W3_2 --> FE["Frontend Engineer:\nFix typebot-migration-dialog.tsx,\nwire Select & Input components"]
    W3_2 --> SEC["Security Engineer:\nValidate tenant isolation & SSRF in import/export"]
    BE --> W3_3["Wave 3.3: Integration Checkpoint & Verification"]
    FE --> W3_3
    SEC --> W3_3
    W3_3 --> QA["QA Engineer:\nExecute automated unit tests & roundtrip migration suites"]
    QA --> W3_4["Wave 3.4: Quality Gate Enforced (tsc, lint, test)"]
```

### Specific Implementation Tasks for Specialists:

1. **Backend Specialist (`backend-engineer`)**:
   - Resolve Zod type reference in `src/lib/typebot/validator.ts` using `z.SafeParseReturnType` or `ReturnType<typeof typebotV6Schema.safeParse>`.
   - Fix block type assignments in `src/lib/typebot/converter.ts` (lines 142, 451, 567) so TypeScript passes with 0 errors.
   - Verify `POST /api/typebot/migrate`, `GET /api/typebot/export`, `POST /api/typebot/import` against all tenant boundary tests.

2. **Frontend Specialist (`frontend-engineer`)**:
   - Fix missing `Input` import in `src/components/flows/typebot-migration-dialog.tsx`.
   - Fix `Select` `onValueChange` callback signature.
   - Verify UI dialog states: flow loading, conversion preview, copy JSON, download, and file upload.

3. **QA Specialist (`qa-engineer`)**:
   - Author roundtrip test suite: `WACRM Flow -> Typebot v6 -> WACRM Flow`.
   - Assert lossless variable mapping and edge integrity.
   - Verify `npx tsc --noEmit` exits with 0 errors.

4. **Security Specialist (`security-engineer`)**:
   - Audit `POST /api/typebot/import` for cross-tenant injection and payload tampering.
   - Verify that webhook blocks with private loopback URLs are flagged or sanitized.

---

## 7. Sign-off & Verification Criteria

Automated gates required for Wave 3 sign-off:
- `npx tsc --noEmit`: 0 errors
- `npm run lint`: 0 errors in typebot modules
- Roundtrip serialization test: 100% equivalence on node keys, edges, and variables.
- Docker containers healthy: `typebot-builder` on 8080, `typebot-viewer` on 8081.

**Signed-off by**: Lead Technical Architect (WACRM Core)  
**Date**: November 14, 2026
