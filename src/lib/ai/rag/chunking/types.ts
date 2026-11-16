// ============================================================
// Semantic Chunker Contracts & Configuration
// Phase 5 — Knowledge Base & RAG Foundations
// ============================================================

export interface TextChunk {
  /** 0-based chunk sequence index within the document */
  chunkIndex: number
  /** Text content of the chunk ready for vectorization and lexical indexing */
  content: string
  /** 1-based page number attribution (e.g. for PDF) */
  pageNumber?: number
  /** Hierarchical heading attribution */
  sectionHeading?: string
  /** Estimated token count */
  tokenCount: number
  /** Exact character count */
  characterCount: number
}

export interface ChunkingConfig {
  /** Desired target character count per chunk (default: 1000) */
  targetChunkSize?: number
  /** Hard maximum character count before force-splitting (default: 1200) */
  maxChunkSize?: number
  /** Overlap window in characters from prior chunk (default: 120) */
  overlapSize?: number
  /** Whether to prepend section headings to chunk text for contextual grounding (default: true) */
  prependHeading?: boolean
}

