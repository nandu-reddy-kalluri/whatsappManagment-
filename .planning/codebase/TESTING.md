---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# Testing Strategy & Structure

**Analysis Date:** 2026-11-08

## Framework & Environment

- **Runner:** Vitest 5.0.5 (`vitest run` for single pass, `vitest` for watch mode)
- **Environment:** Node.js test environment (`environment: "node"` in `vitest.config.ts`)
- **Scope:** 158 test suites covering unit logic, Route Handlers, database helper functions, and flow engines.

## Test File Locations

Tests are co-located directly with source files using `.test.ts` or `.test.tsx` extensions.
Examples:
- `src/lib/ai/generate.test.ts`
- `src/lib/ai/knowledge.test.ts`
- `src/lib/ai/config.test.ts`
- `src/lib/flows/engine.test.ts`
- `src/lib/flows/validate.test.ts`
- `src/app/api/whatsapp/webhook/route.test.ts`
- `src/middleware.test.ts`

## Mocking & Isolation Strategy

1. **Deterministic Test Secrets:**
   - Pre-configured dummy secrets in `vitest.config.ts`:
     ```ts
     env: {
       ENCRYPTION_KEY: "0000000000000000000000000000000000000000000000000000000000000000",
       META_APP_SECRET: "test-meta-app-secret",
     }
     ```
2. **Third-Party API Mocking:**
   - Meta Graph API and AI Provider API calls (OpenAI, Anthropic) are mocked with Vitest (`vi.fn()`, `vi.mock()`).
   - Network calls to external APIs never occur during automated test execution.
3. **Database Mocking:**
   - Test suites use fake database clients and in-memory mock responses (`src/lib/flows/fake-db.test-helper.ts`) to test queries and updates without needing live Supabase connectivity.

## Running Tests

```bash
# Run all tests once
npm test

# Run tests in watch mode
npm run test:watch

# Run a specific test suite
npx vitest run src/lib/ai/generate.test.ts
```

## Coverage Areas

- AI generation, prompt formatting, and human handoff detection.
- RAG document chunking and embedding retrieval fallback.
- Flow engine execution transitions, timeout handling, and node validation.
- WhatsApp inbound webhook parsing, deduplication, and HMAC verification.
- Middleware token refresh and cookie preservation.

---
*Testing analysis: 2026-11-08*
