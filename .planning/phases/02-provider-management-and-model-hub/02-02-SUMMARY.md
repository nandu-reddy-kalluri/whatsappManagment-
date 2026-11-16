# Plan 02-02 Execution Summary: Model Catalog and Dynamic Model Discovery

**Execution Date:** 2026-11-09 to 2026-11-10
**Subsystem:** ai-model-hub
**Status:** Complete & Audited (All 3 Remediation Fixes Applied & Verified)
**Wave:** 2  

## 1. Objectives Completed

### 1.1 Model Catalog & Pricing Calculator Engine (`src/lib/ai/models/catalog.ts`)
- **Core Interfaces:** `CatalogModel`, `ModelPricing`, `ModelFilterOptions`, `CostEstimate`, `DiscoveredModelSummary`, `PricingProvenanceResult`.
- **Mathematical Cost Estimator (`estimateCost`):** Computes input, output, and cached prompt token costs in USD formatted to 6 decimal places. Accurately distinguishes local Ollama inference (`pricingTier: 'local_inference'`, $0.00 cloud token billing) while explicitly displaying that host hardware/compute infrastructure costs apply, and safely flags unpriced models (`hasUnknownPricing: true`, `pricingTier: 'unpriced'`) without fabricating prices.
- **Pricing Provenance & Staleness:** `normalizePricingRow` calculates verification status (`current`, `stale` for >180 days, `unverified`) with external official source URL tracking.
- **In-Memory Filtering & Sorting (`filterCatalogModels`):** Multi-dimension search across model name, ID, and provider; filtering by provider, category, and capability booleans (`supportsTools`, `supportsVision`, `supportsStreaming`, `supportsStructuredOutput`); connected-providers-only filtering; sorting by name, context window (descending), or price per 1M tokens (low/high).
- **Database Querying:** `listCatalogModels` and `getCatalogModel` query `model_catalog` and `current_model_pricing` view with PostgREST, overlaying connected provider flags.
- **Live Zero-Token Discovery (`discoverProviderModels`):** Queries live provider endpoints (`/models` or `/tags` for Ollama) enforcing 4000ms timeout, SSRF protection (`validateProviderBaseUrl`), `redirect: 'manual'` (prohibiting 3xx bounces), and strict `x-goog-api-key` header authentication for Gemini.

### 1.2 Model Catalog & Discovery API Routes (`src/app/api/ai/models/`)
- **`GET /api/ai/models`:** Authenticated endpoint (viewer+). Parses query parameters (`search`, `provider`, `category`, `tools`, `vision`, `streaming`, `structured`, `onlyConnected`, `sort`). Queries active providers for caller's account, calls `listCatalogModels`, and returns `{ models, total, connectedProvidersCount }`.
- **`GET /api/ai/models/[id]`:** Authenticated endpoint (viewer+). Returns detailed single model specification and historical pricing audit records from `model_pricing`. Returns 404 for unknown IDs.
- **`POST /api/ai/models/discover`:** Admin+ only endpoint. Scoped strictly by caller's `account_id`; decrypts credentials in-memory; queries connected endpoints; matches discovered models against `model_catalog`; reports newly discovered models alongside any graceful provider connection warnings without failing other providers.

### 1.3 Interactive Filter Bar & Catalog Grid Components (`src/components/models/`)
- **`ModelFilterBar`:** Debounced text search with clear button, provider select dropdown, category pill selectors (All, General Chat, Reasoning, Fast & Lightweight, Coding), capability toggle chips (Tools, Vision, Streaming, JSON), "Connected Only" toggle with live count badge, sort dropdown, and "Discover Live" on-demand trigger.
- **`ModelCatalogGrid`:** Responsive 3-column card grid rendering provider badges, model names/IDs, context window pills (`128k ctx`, `1M ctx`, or safe `Dynamic ctx`), max output tokens, capability icons, price-per-million breakdown (`$X.XX in / $Y.YY out`), verified provenance badges with external links to official documentation sources, uncataloged discovery badges, and "Test in Playground" action button. Handles empty states gracefully via `StateEmpty`.

### 1.4 Dashboard Model Hub Page (`src/app/(dashboard)/models/page.tsx`)
- Replaced Phase 1 static preview tier cards and placeholder notices with live, interactive `ModelFilterBar` and `ModelCatalogGrid`.
- Integrated `<AiProvidersManager />` with bi-directional synchronization (`onProviderChange` triggers model catalog reload).
- Four reactive summary KPI metric cards: Total Models, Ready to Run (connected), Connected Providers, and dynamic Pricing Provenance.

---

## 2. Post-Implementation Remediation Fixes

During the post-implementation technical audit, three issues were identified and remediated:

### Fix 1: Removal of Duplicated Catalog Implementation
- **File:** `src/lib/ai/models/catalog.ts`
- **Issue:** Lines 471–941 contained an accidental duplicate block of lines 1–470, causing TypeScript TS2300/TS2323 errors and Vitest parser failure.
- **Remediation:** Truncated the duplicate block. Verified all types, interfaces, functions, and exports are cleanly intact.

### Fix 2: Dynamic Model Discovery Rendering in UI
- **Files:** `src/lib/ai/models/catalog.ts`, `src/app/(dashboard)/models/page.tsx`, `src/components/models/model-catalog-grid.tsx`
- **Issue:** Discovery API returned `data.discovered`, but `models/page.tsx` was discarding it and reloading only `model_catalog`. Uncataloged models (such as local Ollama models or custom models) did not appear in the grid.
- **Remediation:**
  - Built `mergeDiscoveredModels()` in `catalog.ts`: filters out models matching database catalog IDs, merges uncataloged models with safe metadata fallbacks, and deduplicates repeated discoveries using an ID Map.
  - In `models/page.tsx`, maintained `discoveredModels` state and computed `displayModels` merging catalog models and unique discovered models with full search/filter/sort support.
  - In `model-catalog-grid.tsx`, added a distinct `Discovered` badge for uncataloged models and resilient context limit fallbacks (`Dynamic ctx` when missing or 0).
  - Failed discovery preserves existing catalog and discovered models intact.

### Fix 3: Dynamic Pricing Provenance KPI
- **Files:** `src/lib/ai/models/catalog.ts`, `src/app/(dashboard)/models/page.tsx`
- **Issue:** The KPI card hardcoded `"100%"` with `"Verified official sources"` regardless of actual pricing status or discovered models.
- **Remediation:**
  - Built `calculatePricingProvenance(models)` in `catalog.ts`: calculates the exact percentage of displayed models with current verified pricing (`isVerified: true`, `verificationStatus: 'current'`).
  - Stale pricing (>180d), unverified pricing, and missing pricing are strictly excluded from the verified count.
  - Ollama local inference is categorized separately and excluded from verified commercial API pricing.
  - Empty catalog is handled safely, returning `0%` and displaying `"No models displayed"` without division by zero.
  - Denominator is clearly defined as `displayModels.length` (`totalCount`). Discovered uncataloged models (which have missing pricing) increment the denominator and never inflate the percentage.

---

## 3. Verification & Quality Gates

1. **Unit & Integration Tests:**
   - `catalog.test.ts`: **34/34 passing** (21 core catalog + 5 dynamic discovery merging + 8 pricing provenance KPI tests).
   - `route.test.ts`: **13/13 passing** (models API tests).
   - `registry.test.ts`: **20/20 passing** (provider registry tests).
   - `providers/route.test.ts`: **18/18 passing** (provider management API tests).
   - Combined AI tests: **85/85 passing**.

2. **Full Repository Regression Suite:**
   - Command: `npm test` (`vitest run`)
   - Result: **166/166 test files passed, 1,809/1,809 tests green** (16.09s).

3. **TypeScript Typecheck:**
   - Command: `npm run typecheck` (`tsc --noEmit`)
   - Result: **0 errors (code 0)**.

4. **ESLint:**
   - Command: `npm run lint`
   - Result: **0 errors, 39 baseline warnings (code 0)**. Zero new warnings introduced.

5. **Next.js Production Build:**
   - Command: `npm run build`
   - Result: **61/61 static and dynamic routes compiled successfully (code 0)**.

---

## 4. Known Limitations & Technical Context

1. **Pagination:** Discovery endpoints query the default model lists (e.g., Anthropic default limit 20, OpenAI full list). Pagination cursors are not yet needed for current primary model tiers but can be added in future maintenance waves.
2. **Client-Side Discovered Model State:** Dynamically discovered uncataloged models are held in client state during the session. They are not persisted to PostgreSQL `model_catalog` because runtime authenticated users have strictly read-only RLS access (`model_catalog_select`). Permanent additions to the official catalog remain managed via migrations or administrative seeding.
3. **Local Inference Cost Profile:** Ollama models are represented with $0.00 cloud API billing but display an explicit note: *"Self-hosted local inference. Host compute & hardware infrastructure expenses apply."* Local inference is excluded from commercial API pricing provenance calculations.
