# WACRM Phase 10 — Track A: Typebot Feature Inventory
**Exhaustive Audit of Typebot Capabilities, Architecture Packages & Parity Mapping**

---

## 1. Overview

This document provides a comprehensive inventory of all features, packages, blocks, and services present in the target **Typebot** platform (`baptisteArno/typebot.io`). Each capability is mapped to its underlying package path, evaluated for integration complexity into WACRM, and checked against WACRM's current architectural state.

---

## 2. Core Package Architecture

| Package / App | Path in Monorepo | Purpose & Description | Integration Approach in WACRM |
|---|---|---|---|
| **`apps/builder`** | `apps/builder/` | Next.js visual flow editor, dashboard, block configuration side-panels, theme designer, and analytics views. | Embed/integrate as the workflow canvas within WACRM `/flows/[id]/edit`. |
| **`apps/viewer`** | `apps/viewer/` | High-performance public web chat runner for embedded web typebots and hosted landing pages. | Deploy as WACRM Web Chat widget and preview runner. |
| **`packages/bot-engine`** | `packages/bot-engine/` | Core conversational execution engine, state machine, block step resolution, and session management. | Extend with WACRM Central Agent Runtime and WhatsApp/Telegram adapters. |
| **`packages/schemas`** | `packages/schemas/` | Zod validation schemas and TypeScript type definitions for all Typebot entities, blocks, and settings. | Direct package import or unified schema bundle. |
| **`packages/forge`** | `packages/forge/` | Standardized SDK and declarative integration framework for external block connectors (AI, CRM, Sheets, Slack). | Core framework for adding WACRM-specific integration blocks. |
| **`packages/db` / `packages/prisma`** | `packages/db/` | Prisma ORM schema, migrations, database queries, and client generation. | Migrate into PostgreSQL schema or integrate alongside Supabase client. |
| **`packages/lib`** | `packages/lib/` | Cross-cutting utilities: cryptography, safe string manipulation, URL validators, and telemetry. | Shared utilities aligned with WACRM libraries. |
| **`packages/embeds`** | `packages/embeds/` | Web embedding library (Standard, Popup, Bubble) for embedding bots on external websites. | Branded as WACRM Web Chat SDK. |

---

## 3. Visual Builder & Canvas Inventory

| Feature | Typebot Implementation | Package / File Reference | WACRM Equivalent / Status | Complexity |
|---|---|---|---|:---:|
| **Drag-and-Drop Canvas** | React Flow / `@xyflow/react` interactive canvas with smooth panning, zooming, and snapping. | `apps/builder/src/features/graph/` | Existing `@xyflow/react` canvas in `src/components/flows/flow-canvas.tsx`. | Medium |
| **Block-in-Group Structure** | Nodes are organized into visually grouped cards. Internal blocks execute sequentially; outgoing connections branch to other groups. | `packages/schemas/src/groups/` | Missing in WACRM (WACRM currently has single-node tiles). | High |
| **Edge Routing & Handles** | Dynamic bezier / straight edges connecting block handles to group input handles. Supports multi-handle branching. | `apps/builder/src/features/graph/components/nodes/` | Native edge derivation in `src/lib/flows/edges.ts`. | Medium |
| **Undo / Redo** | Full history stack tracking graph mutations, block additions, deletions, and edge connections. | `apps/builder/src/features/editor/hooks/useHistory.ts` | Not currently present in WACRM list editor; supported in React Flow. | Medium |
| **Copy / Paste** | Duplicate individual blocks or entire groups with newly generated unique IDs and updated relative coordinates. | `apps/builder/src/features/graph/helpers/copyPaste.ts` | Partially supported in WACRM via manual node clone. | Low |
| **Keyboard Shortcuts** | Standard shortcuts: `Ctrl+Z` (Undo), `Ctrl+Y` (Redo), `Delete`/`Backspace`, `Ctrl+C`, `Ctrl+V`, `Space+Drag` (Pan). | `apps/builder/src/features/editor/components/Shortcuts.tsx` | Standard keyboard handling in `@xyflow/react`. | Low |
| **Search & Quick Add** | Floating palette / search dialog to quickly find and drop new blocks onto the canvas. | `apps/builder/src/features/graph/components/nodes/block/` | Dropdown menu in WACRM `flow-canvas.tsx`. | Low |
| **Minimap & Navigation** | Interactive minimap showing bird's-eye view of workflow nodes, zoom controls, and fit-view button. | `apps/builder/src/features/graph/components/Minimap.tsx` | Implemented in `src/components/flows/flow-canvas.tsx`. | Low |
| **Template Gallery** | Pre-built templates (Lead generation, Customer Support, Quiz, NPS survey, FAQ). | `apps/builder/src/features/templates/` | Implemented in `src/lib/flows/templates.ts`. | Low |

---

## 4. Conversational Blocks Inventory

### 4.1 Bubble Blocks (Render-only)
- **Text Bubble:** Rich text, markdown support, bold/italic, hyperlink rendering, variable interpolation (`{{var}}`). (`packages/schemas/src/features/blocks/bubbles/text`)
- **Image Bubble:** Public image URL or direct file upload, preview rendering, alt text, click-to-expand. (`packages/schemas/src/features/blocks/bubbles/image`)
- **Video Bubble:** Video URL (MP4, YouTube, Vimeo, Loom embeds). (`packages/schemas/src/features/blocks/bubbles/video`)
- **Audio Bubble:** Audio playback with audio player controls (MP3, WAV, OGG). (`packages/schemas/src/features/blocks/bubbles/audio`)
- **Embed Bubble:** Inline iframe embedding of arbitrary web applications and forms. (`packages/schemas/src/features/blocks/bubbles/embed`)

### 4.2 Input Blocks (Capture user input & suspend run)
- **Text Input:** Single-line or multi-line plain text capture, placeholder configuration, min/max length validation. (`packages/schemas/src/features/blocks/inputs/text`)
- **Number Input:** Numeric values with min/max bounds and step controls. (`packages/schemas/src/features/blocks/inputs/number`)
- **Email Input:** Email validation regex with automatic error reprompting. (`packages/schemas/src/features/blocks/inputs/email`)
- **Phone Input:** International phone format validation with country selector. (`packages/schemas/src/features/blocks/inputs/phone`)
- **URL Input:** Valid web URL input with protocol validation. (`packages/schemas/src/features/blocks/inputs/url`)
- **Date Input:** Datepicker with range selection and format options. (`packages/schemas/src/features/blocks/inputs/date`)
- **Buttons Input:** 1–N interactive buttons, single-select or multi-select, variable assignment, and per-button outgoing branch handles. (`packages/schemas/src/features/blocks/inputs/buttons`)
- **Picture Choice Input:** Selectable visual image cards. (`packages/schemas/src/features/blocks/inputs/pictureChoice`)
- **File Upload Input:** Upload files to S3/storage with mime-type filters and size limits. (`packages/schemas/src/features/blocks/inputs/fileUpload`)
- **Payment Input:** Native Stripe integration for credit card capture and checkout. (`packages/schemas/src/features/blocks/inputs/payment`)
- **Rating / Opinion Scale:** 1–5 stars or 1–10 numeric rating sliders. (`packages/schemas/src/features/blocks/inputs/rating`)

---

## 5. Logic & Control Flow Blocks Inventory

- **Condition Block:** Multi-comparison branch routing (`equals`, `not equals`, `contains`, `does not contain`, `greater than`, `less than`, `is set`, `is empty`). Evaluates variables and routes to matching branch. (`packages/schemas/src/features/blocks/logic/condition`)
- **Set Variable Block:** Assigns constants, arithmetic expressions, string concatenations, or random items to flow-scoped variables. (`packages/schemas/src/features/blocks/logic/setVariable`)
- **Custom Code / Script Block:** Executes sandboxed JavaScript on client or server to transform arrays, parse JSON, or compute complex values. (`packages/schemas/src/features/blocks/logic/script`)
- **Wait / Delay Block:** Suspends execution for $N$ seconds (or minutes) before auto-advancing to the next step. (`packages/schemas/src/features/blocks/logic/wait`)
- **Jump / Link Block:** Redirects execution directly to another group or an external typebot workflow. (`packages/schemas/src/features/blocks/logic/jump`)
- **AB Testing / Randomization Block:** Randomly splits incoming traffic into branches based on percentage weights. (`packages/schemas/src/features/blocks/logic/abTest`)

---

## 6. Integrations & Forge Blocks Inventory

Typebot manages integrations through its declarative **Forge** SDK (`packages/forge`):
- **HTTP Request (Webhook):** Full REST client supporting `GET`, `POST`, `PUT`, `PATCH`, `DELETE`. Custom headers, variable interpolation in URL and body, query parameters, authentication (Basic, Bearer, API Key), and JSONPath response-to-variable mapping.
- **OpenAI Block:** Basic chat completions, system prompts, model choice (`gpt-4o`, `gpt-4-turbo`), temperature, and streaming. *(Note: To be augmented by WACRM Central Agent Runtime).*
- **Google Sheets:** Read rows, append rows, update cell values, search rows.
- **Google Analytics / Pixel:** Track conversion events, custom pageviews, and goals.
- **Send Email (SMTP / Resend):** Send outbound email notifications with templated HTML.
- **Make.com / Zapier:** Pre-built trigger hooks to send structured webhook payloads.
- **Slack:** Post messages or alerts to configured Slack channels.
- **Chatwoot Integration Block:** Typebot includes a native block to handoff web chat sessions to Chatwoot! *(In WACRM, this will be replaced with our native Handoff State Machine).*

---

## 7. Execution Engine & Runtime Lifecycle

- **State Machine Architecture:** `packages/bot-engine/src/executeGroup.ts` processes blocks in a group linearly. If an input block is reached, state is serialized to PostgreSQL/Redis and execution halts awaiting customer reply.
- **Session State Management:** The user session (`sessionId`, `typebotId`, `state: { currentBlockId, variables, answers }`) is saved in the database.
- **Variable Evaluation Engine:** `packages/bot-engine/src/helpers/injectVariables.ts` safely parses strings and replaces `{{var_name}}` with evaluated values.
- **Error Handling & Retries:** Fallback policies for invalid user inputs, timeout reprompts, and error notification handlers.

---

## 8. Publishing, Themes & Embeds

- **Publishing Lifecycle:** Workflows exist in `draft` mode during editing. Clicking **Publish** snapshots the workflow into the published state, preserving live production runs while allowing safe authoring.
- **Custom Themes & Styling:** Full visual control over background color/gradient/image, chat bubble styling (border radius, colors, fonts), avatar images, and custom CSS injection.
- **Embedding Modes:**
  - **Standard Embed:** Inline container `<iframe>` or web component inside any page.
  - **Popup / Modal:** Button triggers full-screen or centered modal chat window.
  - **Bubble / Widget:** Floating launcher button in the bottom-right corner with greeting message.
- **Custom Domains:** CNAME routing allowing bots to be served from user-defined subdomains (`chat.customer.com`).

---

## 9. Parity Assessment Summary

Typebot represents a complete, mature visual conversational engine. Integrating it in Track A provides immediate coverage for **100% of these 45+ features**, while WACRM extends it with:
1. Omnichannel execution (WhatsApp Cloud, Baileys, Telegram).
2. Central Agent Runtime AI power (multi-provider, pgvector RAG, CRM tools).
3. Collaborative unified inbox handoff and customer timeline tracking.
4. Strict Supabase multi-tenant RLS isolation.

