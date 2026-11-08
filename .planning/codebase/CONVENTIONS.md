---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# Coding Conventions

**Analysis Date:** 2026-11-08

## Code Style & Formatting

- **Formatting:** Prettier with 2 spaces, single quotes (`'`), no semicolons in some configs or explicit semicolon patterns per module, trailing commas where valid, and `prettier-plugin-tailwindcss` for class ordering.
- **Linting:** ESLint 9 using Flat Config (`eslint.config.mjs`) extending `eslint-config-next`.
- **TypeScript:** Strict type checking with `noEmit: true` via `npm run typecheck`.

## Naming Patterns

- **Files & Directories:**
  - Kebab-case for utility files, components, and hooks (`use-auth.ts`, `node-config-form.tsx`, `paged-query.ts`).
  - Next.js reserved file conventions: `page.tsx`, `layout.tsx`, `route.ts`, `loading.tsx`.
- **Components:** PascalCase for React component exports (`FlowCanvas`, `AiPlayground`, `InboxChat`).
- **Functions:** camelCase for helper functions and handlers (`generateReply`, `advanceFlowRun`, `encrypt`).
- **Types & Interfaces:** PascalCase (`AiConfig`, `FlowNodeConfig`, `ChatMessage`).

## Architecture & Code Organization Patterns

1. **Separation of Presentation & Business Logic:**
   - React components do not make direct external third-party API calls (e.g. to OpenAI or Meta). They call internal Next.js Route Handlers (`src/app/api/`).
   - Route Handlers validate parameters and invoke business logic in `src/lib/`.
2. **Discriminated Unions for Extensible State:**
   - Used extensively for Flow node types (`node_type: 'start' | 'send_message' | 'send_buttons' | ...`).
   - Used for AI providers (`provider: 'openai' | 'anthropic' | 'openai_compatible'`).
3. **Database Access & Session Scope:**
   - User-initiated requests use `createClient()` from `src/lib/supabase/server.ts` to inherit RLS cookies.
   - Webhooks and async background tasks use `createAdminClient()` strictly on the server with `SUPABASE_SERVICE_ROLE_KEY`.
4. **Credential Security:**
   - Secrets are never hardcoded or stored in plaintext in the database.
   - All external keys are encrypted via `encrypt()` from `src/lib/whatsapp/encryption.ts` using AES-256-GCM.
   - Never log secrets; use redaction or masked strings (`sk-...abcd`).

## Error Handling Patterns

- Domain-specific error classes extending `Error` (e.g. `AiError` with status codes and string error tags).
- Route Handlers wrap operations in `try/catch` blocks and return structured JSON responses:
  ```ts
  return NextResponse.json({ error: error.message }, { status: error.status ?? 500 });
  ```
- Graceful degradation: If embedding fails or vector search is unconfigured, knowledge retrieval falls back to lexical full-text search without breaking message generation.

---
*Conventions analysis: 2026-11-08*
