# Plan 05-03 Summary: Central Agent Runtime RAG Integration, Citations & Standardized Benchmark

**Phase:** Phase 5 — Knowledge Base & RAG  
**Plan:** 05-03  
**Status:** Completed, Verified & Audited  
**Execution Date:** 2026-11-10  
**Git Integrity:** Local working tree preserved, zero commits, zero remote database executions.

---

## 1. Overview of Implementation

Plan 05-03 concludes Phase 5 by integrating the production hybrid retrieval engine into the Central Agent Runtime sandbox, implementing channel-aware conversational citations with multi-layer indirect prompt injection defenses, delivering multi-collection knowledge grounding in the Agent Builder UI with deny-by-default isolation, and establishing an authoritative 36-triple RAG evaluation benchmark harness satisfying requirement **KNOW-05**.

### Key Deliverables Completed:

1. **Shared Boundary Types (`src/lib/ai/rag/citations/types.ts` & `evaluation/types.ts`)**:
   - `ChannelTarget` (`whatsapp`, `telegram`, `web`), `Citation`, `FormattedCitations`, `UntrustedContextOptions`, and `UNTRUSTED_CONTEXT_NOTICE`.
   - `SupportedDocFormat` (PDF, DOCX, CSV, Markdown, TXT, Web Crawl), `RagEvaluationQuery`, `RagGroundTruthDataset`, `EvaluationMetrics`, `FormatMetrics`, and quality gates `BENCHMARK_TARGETS` (`minRecallAt5: 0.85`, `minPrecisionAt5: 0.60`, `minMrr: 0.70`, `minGrounding: 0.95`).

2. **Channel-Aware Citations & Prompt Hardening (`src/lib/ai/rag/citations/formatter.ts`)**:
   - `formatCitationsForChannel`: Deduplicates citations by composite key (`documentId:page:section`) and formats channel-specific syntax:
     - WhatsApp: `*Sources:*` header, bullet `•`, bold title `*Title*`, `(Page X)` and `— Section`.
     - Telegram: `*Sources:*` header, bullet `•`, bold title `*Title*`, `(Page X)` and `— Section`.
     - Web: `**Sources:**` header, list `-`, bold title `**Title**`, `(Page X)` and `— Section`.
   - `escapeUntrustedContext`: Defensively strips prompt injection delimiter mimicry including code fences (````), fake system directives (`### System:`, `[System Instructions]`), XML context breakout tags (`<untrusted_retrieved_context>`, `<retrieved_chunk>`), and numeric/hex entities (`&#60;`, `&#x3c;`).
   - `escapeXmlAttribute`: Sanitizes metadata (`source`, `page`, `section`) on `<retrieved_chunk>` XML tags to prevent attribute injection.
   - `formatUntrustedContext`: Wraps escaped chunks in structured XML `<untrusted_retrieved_context>` prefixed by `UNTRUSTED_CONTEXT_NOTICE`.

3. **Central Agent Runtime Tool Integration & Deny-by-Default Isolation (`src/lib/ai/runtime/tools/knowledge.ts`)**:
   - `executeKnowledgeSearch`: Replaces the mock stub in production runtime sandbox while maintaining 100% backward compatibility for environments lacking Supabase RPC clients.
   - **Deny-by-Default Collection Scoping:** If an agent enables knowledge search without explicitly binding collections (and without explicit `searchAllCollections: true`), it immediately returns `{ status: 'no_collections_configured' }` with **zero database queries**, preventing privilege expansion.
   - Compound tenant isolation: strictly enforces `context.accountId` across hybrid retrieval and document title lookups.
   - Graceful FTS degradation: seamlessly falls back to PostgreSQL lexical full-text search when embedding credentials are unavailable.
   - Information disclosure defense: masks internal database errors to `'Knowledge search encountered an internal error'` in production environments while logging details server-side.

4. **Multi-Collection Knowledge Grounding UI (`src/components/agents/agent-builder-dialog.tsx`)**:
   - Multi-collection selection grid displaying collection names, default badges (`Default`), document counts (`X docs`), and descriptions when `knowledge_search` is enabled.
   - Explicit `searchAllCollections: true` toggle ("Search All Collections") vs scoped collection selection.
   - Deny-by-default warning banner alerting operators when no collections are bound.
   - Accessible keyboard interactions (`role="checkbox"`, `aria-checked`, Enter/Space key handling) and Knowledge Grounding summary in the Review Tab.

5. **Authoritative 36-Triple Ground-Truth Benchmark Dataset (`src/lib/ai/rag/evaluation/benchmark-36-triples.json`)**:
   - Exactly 36 verified evaluation triples spanning all 6 supported document formats (6 PDF, 6 DOCX, 6 CSV, 6 Markdown, 6 TXT, 6 Web Crawl).
   - High-quality realistic enterprise queries, expected document IDs, golden reference answers, and key facts.

6. **Benchmark Evaluator Harness & Runner (`src/lib/ai/rag/evaluation/evaluator.ts` & test suites)**:
   - Evaluator engine implementing document ID deduplication before computing Recall@5, Precision@5, and MRR, avoiding precision distortion from multiple chunks of the same document.
   - Deterministic grounding evaluation using normalized 80% word token overlap heuristic.
   - Per-format breakdown aggregation and strict threshold validation against `BENCHMARK_TARGETS`.

---

## 2. Multi-Agent Wave Verification & Audit Results

- **Wave 1:** Shared type contracts authored independently by Integrations and AI engineers; verified with zero type errors.
- **Wave 2:** Disjoint parallel implementation across Integrations (`formatter.ts`), AI (`knowledge.ts`, `evaluator.ts`, dataset), and Frontend (`agent-builder-dialog.tsx`) engineers.
- **Wave 2.5:** Lead Architect Integration Checkpoint — verified all contracts, resolved ESLint `no-explicit-any` issues, and confirmed all unit tests pass.
- **Wave 3:** Independent Audits & Defect Remediation:
  - **QA Engineer:** **APPROVED** (41 tests passing across `evaluator.test.ts` and `benchmark-runner.test.ts`; verified formulas, deduplication, edge cases, and 36-triple schema).
  - **Security Engineer:** **APPROVED** (20 tests passing in `knowledge.security.test.ts`; verified SSRF, tenant isolation, and remediations for SEC-FIND-01 through SEC-FIND-04).

### Quality Gates Summary:
- **Full Vitest Suite:** **195 passed test files (100%), 2,166 passed tests (100%), 0 failures** (+110 new tests across Plan 05-03).
- **TypeScript (`tsc --noEmit`):** **0 errors**.
- **ESLint (`npm run lint`):** **0 errors** on all Plan 05-03 files.
- **Next.js Production Build (`next build`):** Clean pass (Turbopack, 63/63 routes generated).

---

## 3. Benchmark Methodology & Documented Limitations

### A. Synthetic Retrieval Oracle in CI/Unit Test Suite
- The 36-triple benchmark runner (`benchmark-runner.test.ts`) currently validates evaluation pipeline mechanics, ranking formulas, edge cases, and threshold gating using high-fidelity **synthetic retrieval oracles** (both golden passing oracles and degraded/distractor failure oracles).
- **Live Provider Evaluation Status:** End-to-end benchmarking against live vector embeddings and live LLM providers (e.g. OpenAI `text-embedding-3-small` / Gemini `text-embedding-004`) in a staging/production database environment remains an operational runtime validation step requiring active API keys and seeded vector stores in the test account.

### B. Deterministic Grounding Faithfulness Heuristic
- Grounding score calculation in `evaluator.ts` uses a deterministic normalized substring and significant word token overlap heuristic (requiring >= 80% coverage of words with length > 2 characters).
- **Known Limitations:**
  - This heuristic is purely lexical and token-based. It does not prove deep semantic equivalence or capture nuanced logical contradictions if an answer is heavily paraphrased.
  - It serves as a fast, reproducible deterministic regression check. In future operational monitoring phases (Phase 12), this can be complemented by an offline LLM-as-a-judge semantic faithfulness evaluator.

