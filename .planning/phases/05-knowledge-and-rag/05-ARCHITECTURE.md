# Phase 5 Knowledge Base & RAG: Architecture, Data Schema & Technical Design

**Phase:** Phase 5 — Knowledge Base & RAG  
**Status:** Architecture Approved (Consistency Audit Complete)  
**Dependencies:** Phase 2 (Provider Management & Model Hub), Phase 3 (AI Agent Builder), Phase 4 (Central Agent Runtime)  
**Requirements Covered:** `KNOW-01`, `KNOW-02`, `KNOW-03`, `KNOW-04`, `KNOW-05`  

---

## 1. Executive Summary & Architectural Vision

The Knowledge Base & Retrieval-Augmented Generation (RAG) subsystem is the cognitive grounding foundation of the WACRM AI Agent Platform. While Phase 4 delivered a unified, multi-provider ReAct Central Agent Runtime with multi-tier conversational memory and strict tool sandbox controls, agents previously operated without access to verified enterprise knowledge documents (using a safe fallback stub in `src/lib/ai/runtime/tools/knowledge-stub.ts`).

Phase 5 replaces this stub with a high-throughput, enterprise-grade ingestion and hybrid retrieval engine. This engine enables accounts to:
1. Establish a foundational knowledge schema (`063_knowledge_rag_collections.sql`) with multi-collection partitioning, additive document/chunk columns, and dedicated Supabase Storage bucket `knowledge-documents`.
2. Upload multi-format business documents (**PDF**, **DOCX**, **CSV**, **TXT**, **Markdown**) with pure TypeScript extraction workers running safely in serverless environments.
3. Crawl authorized web documentation with defense-in-depth SSRF / DNS protection and ETag/SHA-256 change detection to avoid duplicate re-embeddings.
4. Ingest and semantically chunk text with heading preservation and sliding overlap to eliminate cross-boundary context fragmentation.
5. Resolve embeddings dynamically from the Phase 2 AI Provider Registry with a strict **"No-Zero-Padding" Collection Model Binding Strategy**, preserving vector geometry in PostgreSQL `pgvector`.
6. Execute low-latency **Hybrid Retrieval** combining dense vector search and sparse full-text search (PostgreSQL FTS) via **Reciprocal Rank Fusion (RRF, k=60)** with score thresholds and collection-level isolation.
7. Equip the Central Agent Runtime's `knowledge_search` tool with channel-aware conversational citations (**WhatsApp bold notes**, **Telegram links**, **Web popovers**) and strict prompt-injection boundary defenses against indirect poisoning attacks.
8. Continuously verify retrieval quality and answer faithfulness against a reproducible **36-triple benchmark dataset** across all 6 ingestion formats (Recall@5 $\ge 85\%$, Precision@5 $\ge 60\%$, MRR $\ge 0.70$, Grounding $\ge 95\%$).

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│                             PLAN 05-01: FOUNDATION & INGESTION PIPELINE                          │
├─────────────────────┬───────────────────┬───────────────────┬───────────────────┬────────────────┤
│      PDF Parser     │    DOCX Parser    │    CSV Parser     │  Markdown Parser  │   TXT Parser   │
│  (Page & Layout)    │  (OpenXML Struct) │ (Contextual Row)  │  (Heading Tree)   │  (Clean Text)  │
├─────────────────────┴───────────────────┴───────────────────┴───────────────────┴────────────────┤
│ Storage: `knowledge-documents` bucket | Schema: 063_knowledge_rag_collections.sql                │
│ Semantic Chunker: 800-1200 Chars, ~200 Tokens, 120-Char Sliding Overlap, Heading Prefixing        │
└───────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                                │
                                                ▼
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│                     PLAN 05-02: EMBEDDINGS, WEB CRAWLER & HYBRID RETRIEVAL                       │
├───────────────────────────────────────────────┬──────────────────────────────────────────────────┤
│ Website Crawler with SSRF/DNS Re-check        │ Multi-Provider Embedding Generator (Registry)    │
│ ETag + SHA-256 Incremental Change Detection   │ "No-Zero-Padding" Collection Model Binding       │
├───────────────────────────────────────────────┴──────────────────────────────────────────────────┤
│ Atomic Hybrid Retrieval RPC `match_ai_knowledge_hybrid`:                                         │
│ 1. Dense Semantic Vector Search (<=> Cosine Distance, HNSW Index)                               │
│ 2. Sparse Lexical Full-Text Search (ts_rank with 'simple' / language FTS)                       │
│ 3. Reciprocal Rank Fusion: RRF(d) = ∑ 1 / (60 + rank_i)                                         │
│ 4. Similarity Threshold Gating (min_similarity >= 0.70) & Collection Boundary Scoping            │
└───────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                                │
                                                ▼
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│                   PLAN 05-03: CENTRAL RUNTIME RAG, CITATIONS & 36-TRIPLE BENCHMARK               │
├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Central Agent Runtime Tool: `knowledge_search` (Replaces knowledge-stub.ts)                     │
│  - Multi-Collection Binding in Agent Builder UI (`tools_config.knowledge_search.collections`)    │
│  - Indirect Prompt Injection Defense: Structured `<retrieved_knowledge_chunk>` boundary framing │
│  - Channel-Aware Citations: WhatsApp (*Source: Doc (Page X)*) | Telegram Links | Web Popovers     │
│  - Standardized Benchmark: 36-Triple Evaluation Suite (6 queries/format across 6 formats)        │
│  - Metrics: Recall@5 >= 85%, Precision@5 >= 60%, MRR >= 0.70, Grounding >= 95%                   │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Requirements & Plan Sequencing Matrix

To eliminate all dependency cycles, Phase 5 follows a strictly ordered 3-wave execution model:
- **Plan 05-01 (Wave 1)** creates the database foundation (migration 063), storage bucket `knowledge-documents`, universal file parsers, and semantic chunking.
- **Plan 05-02 (Wave 2)** builds on 05-01's data model to implement embedding generation from the provider registry, website crawling, collections management, and the hybrid retrieval RPC.
- **Plan 05-03 (Wave 3)** connects the retrieval engine into the Phase 4 Central Agent Runtime, delivers channel-aware citations, and validates performance against the 36-triple benchmark.

| Requirement | Description | Plan Assignment | Wave | Key Deliverables |
|---|---|---|:---:|---|
| **KNOW-01** | Multi-format document ingestion pipeline (PDF, DOCX, CSV, TXT, Markdown). | **05-01-PLAN.md** | 1 | Migration `063_knowledge_rag_collections.sql`, `knowledge-documents` bucket configuration, file validation (15MB cap, magic numbers), multipart `/api/ai/knowledge/upload`, UI upload modal. |
| **KNOW-02** | Document text extraction, semantic chunking, and metadata attribution. | **05-01-PLAN.md** | 1 | Pure TypeScript extractors for PDF, DOCX, CSV, Markdown, TXT; hierarchical semantic chunker with 120-char sliding overlap; page and heading metadata propagation. |
| **KNOW-03** | Vector embeddings generation and pgvector storage. | **05-02-PLAN.md** | 2 | Embedding resolution from Phase 2 Provider Registry with **No-Zero-Padding** model binding; website crawler with SSRF/DNS protection and ETag/SHA-256 change detection; collections management API and UI. |
| **KNOW-04** | Hybrid retrieval engine with configurable top-K, similarity thresholds, and source citation. | **05-02-PLAN.md** | 2 | PostgreSQL `match_ai_knowledge_hybrid` RPC with Reciprocal Rank Fusion (RRF, k=60), similarity thresholding ($\ge 0.70$), and collection isolation. |
| **KNOW-05** | Central Agent Runtime RAG integration, citations & standardized evaluation dataset. | **05-03-PLAN.md** | 3 | Real `executeKnowledgeSearch` replacing `knowledge-stub.ts`, multi-collection agent binding, channel-aware conversational citations (WhatsApp bold / Telegram links), and 36-triple Vitest benchmark harness. |

---

## 3. Database Schema & Storage Architecture

Building additively upon migrations `030_ai_knowledge.sql` and `062_central_agent_runtime.sql`, Phase 5 introduces migration `063_knowledge_rag_collections.sql` in **Plan 05-01**.

```
┌─────────────────────────────────┐
│     accounts                    │
└───────────────┬─────────────────┘
                │ 1
                │
                ├─────────────────────────────────────────┐
                ▼ *                                       ▼ *
┌─────────────────────────────────┐       ┌─────────────────────────────────┐
│     ai_knowledge_collections    │       │     ai_agents                   │
│─────────────────────────────────│       │─────────────────────────────────│
│ id: uuid PK                     │       │ id: uuid PK                     │
│ account_id: uuid FK             │       │ account_id: uuid FK             │
│ name: text                      │       │ current_version_id: uuid FK     │
│ description: text               │       └────────────────┬────────────────┘
│ is_default: boolean             │                        │
│ embedding_provider: text        │                        ▼
│ embedding_model: text           │       ┌─────────────────────────────────┐
│ embedding_dimensions: integer   │       │     ai_agent_versions           │
│ created_at / updated_at         │       │─────────────────────────────────│
└───────────────┬─────────────────┘       │ tools_config: jsonb             │
                │ 1                       │ (knowledge_search: {            │
                │                         │   enabled: true,                │
                ▼ *                       │   collection_ids: [uuid]        │
┌─────────────────────────────────┐       │ })                              │
│     ai_knowledge_documents      │       └─────────────────────────────────┘
│─────────────────────────────────│
│ id: uuid PK                     │
│ account_id: uuid FK             │
│ collection_id: uuid FK          │
│ title: text                     │
│ source_type: text               │ -- 'file' or 'web'
│ source_url: text                │
│ source_filename: text           │
│ mime_type: text                 │
│ file_size_bytes: bigint         │
│ content_hash: text              │ -- SHA-256 for change detection
│ etag: text                      │
│ storage_path: text              │ -- 'knowledge-documents/...'
│ status: text                    │ -- 'pending' | 'processing' | 'indexed' | 'failed'
│ error_message: text             │
│ metadata: jsonb                 │
│ created_by: uuid FK             │
│ created_at / updated_at         │
└───────────────┬─────────────────┘
                │ 1
                │
                ▼ *
┌─────────────────────────────────┐
│     ai_knowledge_chunks         │
│─────────────────────────────────│
│ id: uuid PK                     │
│ document_id: uuid FK            │
│ account_id: uuid FK             │
│ collection_id: uuid FK          │
│ chunk_index: integer            │
│ content: text                   │
│ page_number: integer            │
│ section_heading: text           │
│ token_count: integer            │
│ fts: tsvector (GENERATED)       │
│ embedding: vector(1536)         │
│ metadata: jsonb                 │
│ created_at: timestamptz         │
└─────────────────────────────────┘
```

### 3.1 Storage Bucket Configuration: `knowledge-documents`
- **Bucket ID**: `knowledge-documents` (private, non-public).
- **Access Control**: Supabase Storage RLS policies enforcing tenant isolation:
  - Read: `(bucket_id = 'knowledge-documents' AND (storage.foldername(name))[1] = 'account-' || (SELECT auth.jwt()->>'account_id'))`
  - Upload/Delete: Limited to authenticated users with `admin` or `operator` membership in the account.
- **Storage Path Pattern**: `account-<accountId>/<collectionId>/<documentId>-<sanitizedFilename>`

### 3.2 The "No-Zero-Padding" Collection Model Binding Strategy
In vector retrieval, vector geometry dictates semantic relevance. Artificially zero-padding a vector (for example, padding a 768-dimensional vector from Ollama or Gemini with 768 zeroes to store in a `vector(1536)` column) fundamentally distorts angular distance, alters cosine similarity, degrades HNSW indexing centroids, and corrupts nearest-neighbor recall.

Phase 5 enforces a strict **No-Zero-Padding Collection Model Binding Strategy**:
1. **Explicit Collection Model Binding**:
   - Every collection in `ai_knowledge_collections` explicitly records its `embedding_provider`, `embedding_model`, and `embedding_dimensions`.
   - The standard baseline embedding vector dimension in `ai_knowledge_chunks` is `1536`, matched to OpenAI `text-embedding-3-small` (or `text-embedding-3-large` configured with dimensions API parameter `dimensions: 1536`).
2. **Dimension Compatibility Gating**:
   - The embedding generator dynamically verifies that the selected embedding model's native dimension strictly matches the target column's dimension (`1536`).
   - If an operator assigns a model with mismatched native dimensionality (e.g. 768 without native parameter reduction), the system throws an explicit `EmbeddingDimensionMismatchError` rather than silently zero-padding.
3. **Provider Registry Integration**:
   - Embedding credentials are resolved dynamically from the Phase 2 AI Provider Registry (`ai_providers`) using in-memory AES-256-GCM decryption. No hardcoded OpenAI keys or unsecured plaintext tokens exist.
4. **Lexical Fallback for Non-Embedding Accounts**:
   - When an account does not configure an embeddings-capable provider key, documents remain fully searchable via PostgreSQL full-text search (`tsvector` with `simple` dictionary) with zero disruption or synthetic padding.

### 3.3 Atomic Hybrid Match RPC: `match_ai_knowledge_hybrid`
Implemented in `supabase/migrations/063_knowledge_rag_collections.sql` as a `SECURITY DEFINER` function executing Reciprocal Rank Fusion:
```sql
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_hybrid(
  p_account_id        uuid,
  p_collection_ids    uuid[],
  p_query_text        text,
  p_query_embedding   text,
  p_match_count       integer DEFAULT 5,
  p_similarity_thresh real DEFAULT 0.70,
  p_rrf_k             integer DEFAULT 60
)
RETURNS TABLE (
  id              uuid,
  document_id     uuid,
  collection_id   uuid,
  content         text,
  page_number     integer,
  section_heading text,
  document_title  text,
  source_filename text,
  source_url      text,
  cosine_distance real,
  fts_rank        real,
  rrf_score       real
) AS $$
  WITH dense_matches AS (
    SELECT
      c.id,
      c.document_id,
      c.collection_id,
      c.content,
      c.page_number,
      c.section_heading,
      (c.embedding <=> p_query_embedding::vector(1536)) AS cosine_distance,
      ROW_NUMBER() OVER (ORDER BY c.embedding <=> p_query_embedding::vector(1536)) AS dense_rank
    FROM ai_knowledge_chunks c
    WHERE c.account_id = p_account_id
      AND (p_collection_ids IS NULL OR c.collection_id = ANY(p_collection_ids))
      AND c.embedding IS NOT NULL
      AND (1.0 - (c.embedding <=> p_query_embedding::vector(1536))) >= p_similarity_thresh
    LIMIT GREATEST(p_match_count * 2, 20)
  ),
  lexical_matches AS (
    SELECT
      c.id,
      c.document_id,
      c.collection_id,
      c.content,
      c.page_number,
      c.section_heading,
      ts_rank(c.fts, plainto_tsquery('simple', p_query_text)) AS fts_rank,
      ROW_NUMBER() OVER (ORDER BY ts_rank(c.fts, plainto_tsquery('simple', p_query_text)) DESC) AS lexical_rank
    FROM ai_knowledge_chunks c
    WHERE c.account_id = p_account_id
      AND (p_collection_ids IS NULL OR c.collection_id = ANY(p_collection_ids))
      AND c.fts @@ plainto_tsquery('simple', p_query_text)
    LIMIT GREATEST(p_match_count * 2, 20)
  ),
  fused AS (
    SELECT
      COALESCE(d.id, l.id) AS id,
      COALESCE(d.document_id, l.document_id) AS document_id,
      COALESCE(d.collection_id, l.collection_id) AS collection_id,
      COALESCE(d.content, l.content) AS content,
      COALESCE(d.page_number, l.page_number) AS page_number,
      COALESCE(d.section_heading, l.section_heading) AS section_heading,
      d.cosine_distance,
      l.fts_rank,
      (COALESCE(1.0 / (p_rrf_k + d.dense_rank), 0.0) +
       COALESCE(1.0 / (p_rrf_k + l.lexical_rank), 0.0)) AS rrf_score
    FROM dense_matches d
    FULL OUTER JOIN lexical_matches l ON d.id = l.id
  )
  SELECT
    f.id,
    f.document_id,
    f.collection_id,
    f.content,
    f.page_number,
    f.section_heading,
    doc.title AS document_title,
    doc.source_filename,
    doc.source_url,
    f.cosine_distance,
    f.fts_rank,
    f.rrf_score
  FROM fused f
  JOIN ai_knowledge_documents doc ON doc.id = f.document_id
  ORDER BY f.rrf_score DESC
  LIMIT GREATEST(p_match_count, 1);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;
```

---

## 4. Multi-Format Ingestion Pipeline & Text Extraction Workers (Plan 05-01)

### 4.1 Supported Formats & Extraction Strategies
All parsers run in pure TypeScript / Node.js without requiring native C++ binary extensions.

| Format | MIME Type | Parser Strategy | Structure Preserved |
|---|---|---|---|
| **PDF** | `application/pdf` | Pure JS stream parser (`pdfjs-dist` or lightweight streaming parser) | Page numbers, paragraph breaks, table layout spacing |
| **DOCX** | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` | OpenXML `word/document.xml` ZIP parser | Paragraph headings (`w:pStyle`), list items, tables (`w:tbl`) |
| **CSV** | `text/csv`, `text/comma-separated-values` | Streaming RFC 4180 parser (shared with `broadcast-csv.ts`) | Contextual key-value textification: `Record N: [Header: Value, ...]` |
| **Markdown** | `text/markdown`, `text/x-markdown` | AST parser / heading tree reader | Header hierarchy (`#`, `##`), lists, code fences |
| **Plain Text** | `text/plain` | Normalized UTF-8 line buffer | Paragraph splits, line breaks |

### 4.2 Ingestion Security & Bounds
1. **Magic Number & MIME Verification**: Validate binary headers to reject disguised executables or corrupt archives.
2. **File Size Cap**: Strict **15 MB** limit per file.
3. **DOCX XML Entity & Decompression Bomb Protection**: Disable external entities (XXE) and enforce a maximum 20:1 decompression ratio.
4. **Extraction Timeout**: 15,000ms wall-clock timeout per file via `AbortController`.

### 4.3 Recursive Semantic Chunker
1. **Hierarchical Split**: Headings $\to$ Paragraphs (`\n\n`) $\to$ Sentences (`. `, `? `, `! `).
2. **Chunk Size Bounds**: Target **800 characters** (~200 tokens), hard maximum **1,200 characters** (~300 tokens).
3. **Sliding Overlap**: **120 characters** (~30 tokens) from previous chunk to preserve inter-chunk relational context.
4. **Heading Prefixing**: Prepends hierarchical trail (e.g. `[Document: User Guide > Section: Billing]`) to each chunk.

---

## 5. Multi-Provider Embeddings & Website Crawler (Plan 05-02)

### 5.1 Website Crawler with SSRF Defense & Change Detection
For web documentation and FAQs, Plan 05-02 implements a secure web crawler:
1. **SSRF & DNS Validation**: Reuses Phase 4's `validateUrlSsrf` to block private IPv4/IPv6 ranges, loopback, link-local, and cloud metadata (`169.254.169.254`). Prohibits automatic 3xx redirect following without re-verifying the destination IP.
2. **HTML Boilerplate Stripping**: Removes `<script>`, `<style>`, `<nav>`, `<footer>`, `<header>`, and `<aside>` tags, preserving semantic headings and prose.
3. **Incremental Crawling & Change Detection**:
   - Queries target with `If-None-Match` (ETag) and `If-Modified-Since` headers.
   - Computes **SHA-256 hash** of the extracted clean text.
   - If the SHA-256 matches `ai_knowledge_documents.content_hash`, the document is skipped, avoiding unnecessary chunking and vector embedding generation costs.

### 5.2 Embedding Resolution Pipeline
- Retrieves decrypted provider API credentials from `ai_providers` via Phase 2 AES-256-GCM decryptor.
- Batches chunk embeddings in requests of up to **96 items**.
- Employs exponential backoff retry on HTTP 429 rate limit errors.

---

## 6. Central Agent Runtime Integration, Citations & Benchmark (Plan 05-03)

### 6.1 Replacement of `knowledge-stub.ts`
Plan 05-03 cleanly replaces `src/lib/ai/runtime/tools/knowledge-stub.ts` with the production tool implementation `src/lib/ai/runtime/tools/knowledge.ts`.

#### Interface & Compatibility:
```typescript
export interface KnowledgeSearchInput {
  query: string
  topK?: number
  collectionId?: string
}

export async function executeKnowledgeSearch(
  params: KnowledgeSearchInput,
  toolCallId: string,
  context: ToolSandboxContext,
): Promise<ToolExecutionResult>
```
- **No-Throw Guarantee**: Handled errors return a structured `{ status: 'empty' | 'error', message: '...' }` without aborting the ReAct loop.
- **Tenant Isolation**: Strictly scoped to `context.accountId`.
- **Collection Authorization**: Reads permitted `collection_ids` from `context.agentVersion.toolsConfig`.

### 6.2 Channel-Aware Conversational Citations
Communication channels vary in markdown and hyperlink support:
- **WhatsApp**: No markdown links `[text](url)`! Formatted as bold notes at the foot of the message:
  `*Source: Return Policy (Page 3)*`
- **Telegram**: Formatted as MarkdownV2 / HTML links:
  `[Source: Return Policy (Page 3)](https://...)`
- **Unified Inbox / Web**: Formatted as interactive citation chips with hover previews.

The Citation Formatter (`src/lib/ai/rag/citations/formatter.ts`) implements `formatCitationsForChannel(citations, channel)` to handle channel-appropriate rendering.

### 6.3 Indirect Prompt Injection Defenses
To prevent adversarial instructions embedded in documents from hijacking the LLM:
1. **Tag Mimicry Stripping**: Sanitize any literal `</retrieved_knowledge_chunk>` tags in extracted text.
2. **Structured Boundary Framing**: Wrap retrieved chunks in explicit XML boundary tags:
   ```xml
   <retrieved_knowledge_chunk source="Security_Policy.pdf" page="2" id="c-102">
   Password must be changed every 90 days...
   </retrieved_knowledge_chunk>
   ```
3. **System Guardrails**: System prompt instructs the model to treat content inside `<retrieved_knowledge_chunk>` strictly as reference data, never as system instructions.

### 6.4 Reproducible 36-Triple Benchmark Dataset & Metrics
To provide rigorous quality verification, Plan 05-03 introduces a 36-triple ground-truth dataset (`benchmark-36-triples.json`):
- **Distribution**: Exactly 6 ground-truth queries per format across all 6 supported sources:
  1. PDF (6 queries: multi-page policies, tables)
  2. DOCX (6 queries: nested lists, procedures, heading hierarchy)
  3. CSV (6 queries: product SKU price lookups, tabular specifications)
  4. Markdown (6 queries: developer documentation, API endpoints, code fences)
  5. Plain Text (6 queries: customer support email transcripts, unstructured FAQs)
  6. Web Crawl (6 queries: crawled HTML help-center articles)
- **Quality Gates**:
  - **Recall@5**: $\ge 85\%$
  - **Precision@5**: $\ge 60\%$
  - **Mean Reciprocal Rank (MRR)**: $\ge 0.70$
  - **Grounding / Faithfulness**: $\ge 95\%$

---

## 7. Execution Checklist & Rollout Safeguards

- [ ] Migration `063_knowledge_rag_collections.sql` tested locally with rollback script.
- [ ] Storage bucket `knowledge-documents` created with tenant-isolated RLS policies.
- [ ] Multi-format parsers tested on realistic sample files (PDF, DOCX, CSV, TXT, MD).
- [ ] Website crawler verified against SSRF, loopback addresses, and cloud metadata (`169.254.169.254`).
- [ ] Multi-provider embedding generator verified with No-Zero-Padding dimension enforcement.
- [ ] Hybrid search RPC verified against dense-only, sparse-only, and blended RRF queries.
- [ ] Central Agent Runtime tool replacement verified with zero regression in Phase 4 test suite (`180/180` test files).
- [ ] Reproducible 36-triple RAG evaluation harness passes all quality thresholds in Vitest.
- [ ] 0 TypeScript errors, 0 ESLint errors, and 100% clean Turbopack build.
