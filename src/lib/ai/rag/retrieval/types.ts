// ============================================================
// Hybrid Retrieval Engine — Boundary Types & Data Structures
//
// Invariants:
// 1. Tenant boundary enforcement: all retrieval queries require accountId.
// 2. Hybrid fusion: merges dense vector similarity and sparse FTS ranks.
// 3. Graceful degradation: falls back to FTS when embeddings are unavailable.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

export interface RetrievalOptions {
  query: string
  accountId: string
  collectionIds?: string[]
  collectionId?: string
  topK?: number
  similarityThreshold?: number
  supabase: SupabaseClient
}

export interface ScoredChunk {
  id: string
  document_id: string
  collection_id: string | null
  account_id: string
  chunk_index?: number
  content: string
  page_number: number | null
  section_heading: string | null
  similarity: number
  source_type: 'hybrid' | 'fts_only'
}

export interface HybridSearchResult {
  chunks: ScoredChunk[]
  query: string
  topK: number
  similarityThreshold: number
  usedEmbedding: boolean
  collectionId?: string
}
