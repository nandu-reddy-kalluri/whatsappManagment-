# Phase 5: Knowledge Base & Grounded RAG — Frontend & UI/UX Architecture Specification

**Role**: Agent 2 – Specialist Frontend Engineer  
**Scope**: Research & UI/UX Design Contract (No production code / no migrations)  
**Status**: Completed & Ready for Review  
**Date**: November 2026  

---

## 1. Executive Summary & Design System Alignment

Phase 5 introduces a production-ready **Knowledge Base & Grounded RAG Engine** to the WACRM AI Agent Platform. This subsystem empowers business operators to ingest multi-format enterprise documentation (PDF, DOCX, CSV, TXT, Markdown, and Live Website URLs), inspect the resulting vector chunks, verify semantic similarity retrieval, and bind specific knowledge collections directly to AI Agents configured in Phase 3.

### Design System Tech Stack:
- **Framework**: Next.js 16 (App Router, React 19 Client & Server Components).
- **Styling**: Tailwind CSS v4 (`@theme inline` with CSS variables for OKLCH surfaces: `--card`, `--card-2`, `--border`, `--primary`, `--primary-soft`, `--status-good`, `--status-warning`, `--status-critical`).
- **Primitives**: `@base-ui/react` (Base UI / Radix UI compliant dialog, sheet, popover, tabs, select, and switch primitives).
- **Iconography**: `lucide-react` (semantic document format icons, status spinners, verification indicators).
- **Notifications**: `sonner` (`toast.success`, `toast.error`, `toast.promise` for background vectorization progress).
- **Existing Dashboard Patterns**: Seamless integration with `DashboardShell`, `Sidebar`, `StateEmpty`, `StateLoading`, `StateError`, and `ConfirmationDialog`.

---

## 2. Directory Layout & Component Architecture

All frontend components for Phase 5 are organized cleanly under `src/components/knowledge/` and integrated into the existing `/knowledge` dashboard route and the Phase 3 Agent Builder:

```text
src/
├── app/
│   └── (dashboard)/
│       └── knowledge/
│           ├── page.tsx                     # Main Knowledge Base Dashboard page (Client Component)
│           └── loading.tsx                  # Next.js route streaming skeleton
├── components/
│   ├── knowledge/
│   │   ├── knowledge-dashboard.tsx          # Orchestrator: metrics, filters, catalog view
│   │   ├── knowledge-metrics-bar.tsx        # 4 KPI stat tiles (Docs, Chunks, Storage, Latency)
│   │   ├── collection-nav-tabs.tsx          # Horizontal collection pill tabs + "New Collection"
│   │   ├── document-catalog-grid.tsx        # Toggleable Grid / Table catalog view
│   │   ├── document-card.tsx                # Card view component for individual document
│   │   ├── document-table-row.tsx           # Table row component with status & action dropdown
│   │   ├── document-upload-modal.tsx        # Drag-and-drop batch upload drawer/modal
│   │   ├── url-ingestion-dialog.tsx         # Web crawling & sitemap ingestion modal
│   │   ├── chunk-inspector-sheet.tsx        # Slide-over drawer: chunk boundaries + RAG playground
│   │   ├── chunk-card.tsx                   # Individual chunk viewer with token count & preview
│   │   ├── rag-search-playground.tsx        # Interactive retrieval test bar with similarity scoring
│   │   └── collection-create-dialog.tsx     # Lightweight dialog to create/edit collections
│   └── agents/
│       └── agent-builder-dialog.tsx         # [Phase 3 Enhancement] "Knowledge Collections" section in Tools tab
└── lib/
    └── ai/
        └── knowledge/
            └── types.ts                     # Frontend domain types for docs, chunks, collections, retrieval
```

---

## 3. Detailed UI/UX Specifications

### 3.1. Knowledge Base Dashboard (`/knowledge`)

#### A. Layout & Header
- **Breadcrumb & Title Bar**:
  - Left: Book icon (`BookOpen`) inside an accent container (`bg-primary/10 text-primary`), page title **"Knowledge Base & RAG"**, and subtitle *"Ground your AI agents with domain documentation, PDF manuals, website crawls, and pgvector semantic retrieval"*.
  - Right Quick Actions:
    1. **"Upload Documents"** button (`Button variant="default"`, icon `UploadCloud`): Opens batch file upload modal.
    2. **"Ingest Website"** button (`Button variant="outline"`, icon `Globe`): Opens website crawler dialog.
    3. **"Collections"** dropdown/button (`Button variant="outline"`, icon `FolderKanban`): Manage collections.
    4. **"Settings"** icon link to `/settings?tab=ai`: Direct link to configure OpenAI/pgvector embedding credentials.

#### B. Top Metric KPI Bar (`knowledge-metrics-bar.tsx`)
Four high-density stat tiles displaying live vectorization statistics:
1. **Total Documents**:
   - Number: Count of registered documents across all collections.
   - Subtitle: Breakdown badges: `PDF (4)`, `DOCX (2)`, `URL (8)`, `CSV (1)`, `TXT (3)`.
   - Icon: `FileText` (text-primary).
2. **Vectorized Chunks**:
   - Number: Total pgvector chunk rows in database (e.g. `1,428 Chunks`).
   - Subtitle: `~428k tokens embedded` (text-embedding-3-small, 1536 dims).
   - Icon: `Database` (text-emerald-500).
3. **Storage & Collections**:
   - Number: Total collections count (e.g. `5 Collections`).
   - Subtitle: Total storage size (e.g. `14.2 MB total`).
   - Icon: `Layers` (text-blue-500).
4. **Hybrid RAG Status**:
   - Indicator: Pulsing green status dot + **"Operational"**.
   - Subtitle: `pgvector Cosine + BM25 Lexical (RRF)` · Avg latency: `38ms`.
   - Icon: `CheckCircle2` (text-emerald-500).

#### C. Collection Navigation Tabs (`collection-nav-tabs.tsx`)
- Modern horizontal pill tab bar:
  - `All Documents (24)` [Active by default]
  - `Customer Support FAQ (12)`
  - `Product Manuals & Specs (6)`
  - `Internal Policies (4)`
  - `Pricing & Terms (2)`
  - `+ New Collection` button (opens lightweight creation modal).
- Each pill includes a color-coded dot or collection badge.

#### D. Document Catalog Filter & Search Toolbar
- **Search Input**:
  - Live filter with search icon, placeholder *"Search by document title, collection, or keyword..."*, with keyboard shortcut badge (`⌘K`).
- **Format Filter Dropdown**:
  - Options: `All Formats`, `PDF Documents (.pdf)`, `Word Documents (.docx)`, `Spreadsheets (.csv)`, `Plain Text (.txt)`, `Markdown (.md)`, `Web Pages (URL)`.
- **Indexing Status Filter Tabs/Select**:
  - `All Statuses` | `Indexed` (green) | `Processing` (amber/pulsing) | `Failed` (rose).
- **Sort Dropdown**:
  - `Last Synced (Newest first)`, `Title (A-Z)`, `Most Chunks`, `File Size`.
- **View Mode Switcher**:
  - Toggle between **Grid View** (`LayoutGrid` icon) and **Table View** (`List` icon).

#### E. Document Catalog Data Views
##### 1. Table View (`document-table-row.tsx`)
Responsive table with the following columns:
- **Document & Type**: Format icon badge (PDF = red, DOCX = blue, CSV = green, MD/TXT = gray, URL = purple) + Document Title + Source preview (filename or URL hostname) reflecting `source_type` ('text' | 'file' | 'url') and `file_type` ('pdf' | 'docx' | 'csv' | 'txt' | 'md').
- **Collection**: Colored badge identifying assigned `collection_id` (e.g. `Support FAQ`).
- **Chunks & Tokens**: Metric badge displaying `chunk_count` and `token_count` (e.g. `18 chunks` · `5.4k tokens`).
- **File Size**: Human-readable size computed from `file_size_bytes` (e.g. `1.2 MB` or `42 KB`).
- **Last Synced**: Relative timestamp formatted from `last_synced_at` with calendar icon (e.g. `12 mins ago` or `Nov 10, 2026`).
- **Status Badge**:
  - `indexed`: Green badge with `CheckCircle2` icon.
  - `processing`: Amber badge with spinning `Loader2` and stage text (`Extracting 45%` or `Embedding`).
  - `pending`: Slate/blue badge (`Clock` icon) awaiting background worker ingestion.
  - `failed`: Red badge with `AlertCircle` icon and hover tooltip displaying `error_message`.
- **Quick Actions**:
  - **Inspect** button (`Eye` icon): Opens Chunk Inspector slide-over sheet.
  - **Reindex** button (`RefreshCw` icon): Triggers re-chunking and re-embedding.
  - **More Options** (`...` dropdown): Rename, Move to Collection, Download Source, Delete.

##### 2. Grid View (`document-card.tsx`)
Card view designed for touch screens and broad layouts:
- Top bar: Format icon badge on left, Indexing Status badge on right.
- Middle body:
  - Document Title (truncated at 2 lines, tooltip for full name).
  - Collection pill.
  - 3-metric mini grid: Chunks (`18`), Size (`1.2 MB`), Tokens (`5.4k`).
- Footer:
  - Synced date.
  - Action buttons: "Inspect" primary outline button, "Reindex" icon button, dropdown menu.

#### F. Loading Skeletons, Empty States & Error Boundaries
- **Loading Skeleton (`StateLoading`)**:
  - 4 skeleton metric tiles at top.
  - Shimmering filter bar and 5 pulsing table rows with randomized widths.
- **Empty States (`StateEmpty`)**:
  - *No documents exist*:
    - Graphic: Lucide `BookOpen` inside dotted circle.
    - Title: "Your Knowledge Base is Empty".
    - Description: "Upload PDF product guides, DOCX policies, or crawl your website to give your AI agents factual context for WhatsApp conversations."
    - Actions: Primary button "Upload First Document", Secondary button "Crawl Website".
  - *Filter returns zero matches*:
    - Title: "No documents found".
    - Description: "No documents match your query or filter criteria."
    - Action: Button "Reset All Filters".
- **Error State (`StateError`)**:
  - Handled via React Error Boundary: shows error card with retry button and clear message.

---

### 3.2. Multi-Format Document Upload Flow (`document-upload-modal.tsx`)

#### A. Modal Shell & Stepper
- Implemented as a responsive Dialog (`DialogContent max-w-2xl` on desktop, full-screen drawer on mobile).
- Step indicators: **1. Collection & Target** → **2. Select Files** → **3. Ingestion & Progress**.

#### B. Step 1: Collection Selection / Inline Creation
- Dropdown select listing existing collections.
- Inline "+ Create New Collection" option allowing the user to type a name (e.g. *"2026 Price List"*) and assign a color tag without leaving the modal.

#### C. Step 2: Drag-and-Drop Dropzone
- Large interactive dropzone with dashed border:
  - Default: `border-border bg-muted/20 hover:border-primary/50 hover:bg-muted/30`.
  - Drag Active: `border-primary bg-primary/5 ring-2 ring-primary/20 scale-[1.01]`.
- Center visual:
  - `UploadCloud` icon (h-12 w-12 text-primary).
  - "Drag & drop files here, or **Browse Files**".
  - Supported format badges with icons:
    - `PDF` (`.pdf` up to 25MB)
    - `DOCX` (`.docx` Word documents)
    - `CSV` (`.csv` Tabular data)
    - `TXT / MD` (`.txt`, `.md` Markdown documentation)
- Client-side pre-validation:
  - Validates file extensions and MIME types.
  - Enforces per-file size limit (25MB) and total batch limit (10 files max).
  - Instantly displays non-blocking toast warning for rejected files (e.g. *"file.exe is not supported"*).

#### D. Step 3: Multi-File Batch Queue & Progress Tracker
- When files are staged, an active queue list appears inside the dialog:
  - Each file row displays:
    - Format icon + filename + file size.
    - Dual Stage Progress Bar:
      - **Stage 1 (Upload)**: Browser direct/multipart upload to Supabase storage bucket `knowledge-documents` (path: `${account_id}/${collection_id}/${document_id}.${file_type}`) with progress 0% - 100%.
      - **Stage 2 (Processing)**: Server-side pipeline status (`Extracting text...` → `Recursive Chunking...` → `Embedding vectors (pgvector)...` → `Completed`).
    - Status icon:
      - Pending: Clock icon (`Clock`).
      - Processing: Spinning loader (`Loader2`).
      - Indexed: Green checkmark (`CheckCircle2`).
      - Failed: Red alert circle (`AlertCircle`) with clickable error tooltip displaying `error_message` (e.g. *"Encrypted PDF requires password"*).
  - Action footer:
    - "Upload All (N files)" button with total size calculation.
    - "Cancel" or "Done" button once all files complete processing.

---

### 3.3. Website URL Ingestion Dialog (`url-ingestion-dialog.tsx`)

Designed for crawling public websites, documentation hubs, Notion published pages, or sitemaps.

#### A. Ingestion Mode Switcher
- Segmented control toggle:
  - **Mode 1: Single Webpage** (crawl a single standalone URL).
  - **Mode 2: Sitemap XML / Deep Crawl** (crawl full documentation hierarchy).

#### B. Input & Configuration Controls
- **URL Input Bar**:
  - Input field with `Globe` prefix icon and clear button.
  - Validation: URL format verification (`http://` or `https://`).
- **Collection Assignment**:
  - Dropdown to select or create target knowledge collection.
- **Crawl Depth & Sub-page Settings** (enabled for Mode 2):
  - Slider or Select:
    - `Depth 0`: Root URL only (1 page).
    - `Depth 1`: Root URL + direct links on same domain (up to 25 pages).
    - `Depth 2`: Full subdirectory crawl (up to 100 pages cap).
  - **URL Path Filters**:
    - "Only include paths matching": e.g. `/docs/*`, `/faq/*`.
    - "Exclude paths matching": e.g. `*/changelog*`, `*/login*`.
  - **Page Cap Limit**: Stepper control (default: 50 pages, max 200).
- **Scheduled Sync Policy**:
  - Switch: "Enable Scheduled Auto-Refresh".
  - Frequency Select: `Daily (at 02:00 AM UTC)`, `Weekly (Sunday night)`, `Monthly`, `Manual Trigger Only`.
  - Informs the user: *"WACRM will automatically re-crawl this URL and update vectors whenever content changes."*

#### C. Pre-Crawl URL Discovery Preview
- Button: **"Inspect Discovered Pages"**:
  - Runs a lightweight HEAD / robots.txt check.
  - Displays a collapsible preview list of URLs found before consuming API / vector tokens.
- Submit Button: **"Start Ingestion"** with real-time crawling spinner and progress counter (e.g. *"Scraped 14 of 32 pages..."*).

---

### 3.4. Chunk Inspector & Document Viewer (`chunk-inspector-sheet.tsx`)

A slide-over drawer (`SheetContent side="right"` width: 680px - 760px) providing transparency into the RAG chunking process and enabling admins to test retrieval before publishing agents.

#### A. Document Summary Header
- Document title, format icon, collection badge.
- Metadata pill strip: Total Chunks (`14`), Total Estimated Tokens (`4,820`), Chunking Strategy (`Recursive Character · 800 token target · 100 token overlap`).
- Action buttons: "Re-chunk Document", "Export Chunks (JSON)", "Close Sheet".

#### B. Tab 1: Chunk Boundary Visualization (`chunk-card.tsx`)
- Interactive scrollable list of all extracted chunks for the document.
- **Chunk Card UI**:
  - Header:
    - Chunk Index badge: `Chunk #1 of 14`.
    - Page attribute: `Page 2` (for PDF/DOCX) or `URL: /pricing` (for web crawls).
    - Token count badge: `342 tokens`.
    - Vector Status: `pgvector 1536-dim` (with cosine vector hash preview).
  - Body:
    - Rendered in a clean, high-contrast monospace code container (`bg-muted/30 font-mono text-xs leading-relaxed p-3.5 rounded-lg border border-border`).
    - Visual indicators for chunk boundaries and overlap zones (highlighted in soft blue to show context continuity between sequential chunks).
  - Footer actions:
    - "Copy Chunk Text" (`Copy` icon).
    - "View Metadata" (expands JSON metadata: headers, character offsets, chunk hash).

#### C. Tab 2: Interactive RAG Search Playground (`rag-search-playground.tsx`)
Allows admins to simulate real AI agent retrieval queries against the document or entire collection in real time:
- **Search Query Input**:
  - Search bar with placeholder *"Type a customer question (e.g. 'What is the refund policy for annual plans?')..."*.
  - "Run Test Retrieval" button.
- **RAG Hyperparameter Controls**:
  - **Top-K Slider**: Stepper for number of chunks to retrieve (1 to 10, default 4).
  - **Similarity Threshold Slider**: 0.00 to 1.00 (default 0.70).
  - **Search Strategy Selector**:
    - `Hybrid (Cosine Vector + BM25 Lexical)` [Default]
    - `Vector Semantic Only`
    - `Lexical Keyword Only (FTS)`
- **Retrieval Results List**:
  - Live latency indicator: e.g. `Retrieved 3 chunks in 41ms`.
  - Ranked chunk cards with:
    - **Relevance Score Badge**:
      - `Score: 0.92` (High Match, green `bg-emerald-500/10 text-emerald-600 dark:text-emerald-400`).
      - `Score: 0.74` (Good Match, blue `bg-blue-500/10 text-blue-600`).
      - `Score: 0.61` (Below Threshold, grayed out / strikethrough).
    - **Keyword Highlights**: Yellow background tint on words matching the search query.
    - **Source Attribution**: Document name + page number + chunk position.
    - **LLM Context Preview**: Toggle to see exactly how this chunk is formatted into the LLM system prompt (`<knowledge_context>` tag).

---

### 3.5. Agent Builder Integration (`agent-builder-dialog.tsx`)

Phase 3 created `src/components/agents/agent-builder-dialog.tsx`. In Phase 5, the "Tools & Capabilities" tab (`<TabsContent value="tools">`) is upgraded with a first-class **"Knowledge Collections & Grounded RAG"** configuration section.

#### A. Tools & Capabilities Tab (`value="tools"`) Updates
1. **Master Grounding Switch Card**:
   - Title: **"Knowledge Base Grounding (RAG)"**.
   - Subtitle: *"Equip this agent with factual business answers retrieved from vector collections during conversations."*
   - Switch: Bound to `knowledge_search` tool configuration.
2. **Collection Binding Selector** (visible when enabled):
   - Multi-select collection picker storing `collection_ids: string[]`:
     - Checkbox + Collection Name (`Customer Support FAQ`, `Product Manuals`, etc.).
     - Document count & Chunk count badges (e.g. `12 docs · 340 chunks`).
     - "Select All Collections" toggle.
     - Warning state if no collections exist with quick link to `/knowledge`.
3. **Retrieval Hyperparameter Controls**:
   - **Similarity Threshold Slider (`similarity_threshold: number`)**:
     - Range: `0.50` to `0.95` (step 0.05, default `0.70`).
     - Explanatory note: *"Chunks with similarity score below this threshold are discarded to prevent hallucinations."*
     - Dynamic hint:
       - `< 0.65`: Broad / Exploratory (higher recall, risk of irrelevant snippets).
       - `0.65 - 0.80`: Balanced (recommended for customer support).
       - `> 0.80`: Strict / Exact (high precision, may miss paraphrased questions).
   - **Top-K Snippets Slider (`top_k: number`)**:
     - Range: `1` to `8` chunks (default `4`).
     - Live context token estimate: `~1,400 tokens reserved for knowledge retrieval`.
   - **Retrieval Strategy Select**:
     - `Hybrid RRF (Vector + BM25)` [Recommended]
     - `Semantic Vector Only`
     - `Lexical Keyword Only`
4. **Citation & Answer Grounding Policy**:
   - Checkbox: *"Require agent to include source citation tags in responses (e.g. [Source: Pricing Guide, Page 3])"*.
   - Checkbox: *"Strict Grounding: Forbid agent from answering if knowledge search returns 0 chunks above threshold (triggers fallback or human handoff)"*.

#### B. Review Tab (`value="review"`) Updates
- In Tab 7 (Review & Save), the configuration summary card displays:
  - **Knowledge Base Grounding**:
    - Status: `Enabled (collection_ids: 3 bound: FAQ, Manuals, Policies)`.
    - Retrieval: `Hybrid RRF · similarity_threshold: 0.70 · top_k: 4 · Citations: Required`.

---

## 4. TypeScript Domain & Component Interface Contracts

The following TypeScript definitions are specified for frontend components and data services:

```typescript
// ============================================================
// Phase 5: Knowledge Base & RAG Frontend Domain Interfaces
// Synchronized strictly with Supabase DB Schema & API Contracts
// ============================================================

export type SourceType = 'text' | 'file' | 'url'

export type FileType = 'pdf' | 'docx' | 'csv' | 'txt' | 'md'

export type DocumentIndexingStatus = 'pending' | 'processing' | 'indexed' | 'failed'

export type RetrievalStrategy = 'hybrid' | 'vector' | 'lexical'

export const KNOWLEDGE_STORAGE_BUCKET = 'knowledge-documents' as const

export interface KnowledgeCollection {
  id: string
  account_id: string
  name: string
  description?: string | null
  color_tag?: string
  document_count: number
  total_chunks_count: number
  created_at: string
  updated_at: string
}

export interface KnowledgeDocument {
  id: string
  account_id: string
  collection_id: string
  collection_name?: string
  title: string
  source_type: SourceType
  file_type?: FileType | null
  source_url?: string | null
  storage_path?: string | null // e.g. `${account_id}/${collection_id}/${document_id}.${file_type}`
  file_size_bytes: number
  chunk_count: number
  token_count: number
  status: DocumentIndexingStatus
  error_message: string | null
  processing_progress?: number // 0-100%
  last_synced_at: string // ISO timestamp
  metadata?: {
    page_count?: number
    author?: string
    crawled_at?: string
    refresh_schedule?: 'daily' | 'weekly' | 'monthly' | 'manual'
  }
  created_by?: string | null
  created_at: string
  updated_at: string
}

export interface KnowledgeChunk {
  id: string
  document_id: string
  document_title: string
  collection_id: string
  chunk_index: number
  total_chunks: number
  content: string
  token_count: number
  page_number?: number | null
  section_header?: string | null
  similarity_score?: number // Populated in search playground (0.00 - 1.00)
  has_vector: boolean
  created_at: string
}

export interface DocumentUploadItem {
  id: string
  file: File
  title: string
  collection_id: string
  source_type: 'file'
  file_type: FileType
  file_size_bytes: number
  status: 'pending' | 'uploading' | 'processing' | 'indexed' | 'failed'
  upload_progress: number // 0-100
  error_message: string | null
}

export interface UrlIngestionConfig {
  url: string
  collection_id: string
  is_sitemap: boolean
  crawl_depth: number // 0, 1, 2
  max_pages: number
  include_patterns: string[]
  exclude_patterns: string[]
  refresh_schedule: 'daily' | 'weekly' | 'monthly' | 'manual'
}

export interface ChunkSearchQuery {
  query: string
  collection_ids?: string[]
  document_id?: string
  top_k: number
  similarity_threshold: number
  strategy: RetrievalStrategy
}

export interface ChunkSearchResult {
  chunk: KnowledgeChunk
  score: number
  strategy_match: 'vector' | 'lexical' | 'both'
  latency_ms: number
}

// ------------------------------------------------------------
// Component Props Contracts
// ------------------------------------------------------------

export interface KnowledgeDashboardProps {
  initialDocuments?: KnowledgeDocument[]
  initialCollections?: KnowledgeCollection[]
}

export interface DocumentCatalogGridProps {
  documents: KnowledgeDocument[]
  collections: KnowledgeCollection[]
  loading?: boolean
  error?: string | null
  canEdit?: boolean
  onInspectDocument: (doc: KnowledgeDocument) => void
  onReindexDocument: (doc: KnowledgeDocument) => Promise<void>
  onDeleteDocument: (doc: KnowledgeDocument) => Promise<void>
  onUploadClick: () => void
  onUrlIngestClick: () => void
}

export interface ChunkInspectorSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: KnowledgeDocument | null
  onReindex?: (docId: string) => Promise<void>
}

/**
 * Phase 3 Agent Builder Tab 5 ("Tools & Capabilities") Knowledge Grounding Settings
 * Stored under `AgentToolConfig.settings` for `knowledge_search`.
 */
export interface AgentKnowledgeBindingSettings {
  enabled: boolean
  collection_ids: string[]
  similarity_threshold: number // e.g. 0.70 (0.50 - 0.95)
  top_k: number                // e.g. 4 (1 - 8)
  strategy?: RetrievalStrategy
  require_citations?: boolean
  strict_grounding?: boolean
}
```

---

## 5. UI/UX States, Accessibility (a11y) & Edge Case Matrix

| Interaction Flow | Happy Path | Edge Case / Error State | UI Handling & User Feedback |
| :--- | :--- | :--- | :--- |
| **Document Upload** | User drags 3 PDFs (2MB each). Batch progress finishes in 4s. | User drops password-protected PDF or corrupt DOCX. | Server reports extraction error; specific file row turns red with retry button; other valid files continue without failing the batch. |
| **File Format Validation** | User uploads supported PDF/DOCX/CSV/TXT/MD files. | User tries dragging `.exe`, `.mp4`, or file > 25MB. | Immediate client-side validation; dropzone pulses red border; informative toast: *"Unsupported format or exceeds 25MB limit"*. |
| **Website Crawl** | Enters documentation URL; 18 pages discovered and indexed. | Target URL is blocked by Cloudflare captcha, HTTP 403, or invalid sitemap XML. | URL input displays error alert; URL discovery preview details HTTP status code with troubleshooting guidance. |
| **Chunk Inspection** | Opens slide-over drawer; displays 14 chunks with token counts and page markers. | Large document with > 1,000 chunks (e.g. 300-page manual). | Sheet implements virtualized scrolling (`react-window` or Base UI virtualized viewport) to avoid DOM lag; includes chunk index jump navigation. |
| **Search Test Playground** | Admin types query; 4 relevant chunks return with scores > 0.85 in 35ms. | Admin types irrelevant query; all scores fall below 0.70 threshold. | Empty search state: *"No chunks matched your threshold of 0.70. Try lowering threshold to 0.50 or testing different keywords"*. |
| **Agent Builder Binding** | User selects 2 collections, sets threshold to 0.75, saves agent. | User enables Grounding but has zero collections or pgvector embedding API key is missing. | Inline alert card with amber warning: *"Embeddings API Key required. Configure OpenAI key in Settings to activate semantic search"*, with direct link to settings. |

### Accessibility (a11y) Standards
- Full compliance with **WCAG 2.1 AA**:
  - Minimum contrast ratio of 4.5:1 on text surfaces across both Light and Dark OKLCH color palettes.
  - Keyboard navigation: Full tab stops on search filters, collection pills, document rows, and dialog controls (`Esc` closes modals/sheets).
  - Screen reader announcements: ARIA live regions (`aria-live="polite"`, `role="status"`) for batch upload and scraping progress counters.
  - Interactive sliders: `aria-valuemin`, `aria-valuemax`, `aria-valuenow`, and keyboard arrow step support.

---

## 6. Implementation Phasing Strategy (For Phase 5 Development)

To facilitate smooth implementation across upcoming subtasks, frontend delivery is organized into three sequential plans:

1. **Plan 05-01 (Catalog & Navigation)**:
   - Implement `/knowledge` dashboard shell, KPI metrics bar, collection tabs, and responsive document catalog (table & grid).
   - Integrate `StateLoading`, `StateEmpty`, and `StateError`.
2. **Plan 05-02 (Ingestion Dialogs & Chunk Inspector)**:
   - Implement `DocumentUploadModal` with drag-and-drop batch queue and dual-stage progress.
   - Implement `UrlIngestionDialog` with sitemap crawl depth and scheduled refresh.
   - Implement `ChunkInspectorSheet` with boundary visualizer and interactive RAG test bar.
3. **Plan 05-03 (Agent Builder Binding & Integration)**:
   - Update `src/components/agents/agent-builder-dialog.tsx` Tools tab with Knowledge Collections configuration.
   - Connect collection binding to `knowledge_search` runtime executor.
   - Verification tests for UI components and mock retrieval flows.

---
*Report completed by Agent 2 – Specialist Frontend Engineer.*
