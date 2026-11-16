// ============================================================
// Hybrid Retrieval Engine — Dense Semantic + Sparse FTS Fusion
//
// Invariants:
// 1. Reciprocal Rank Fusion (RRF): Combines pgvector cosine distance and
//    tsvector FTS rank via atomic database RPC.
// 2. Strict tenant isolation: All queries enforce account_id boundary.
// 3. Graceful degradation: Automatically falls back to FTS when embedding
//    credentials are unavailable or embedding generation fails.
// 4. Clamped parameters: topK is bounded to [1, 20]; deduplication ensures
//    chunk identity uniqueness.
// ============================================================

import { toVectorLiteral } from '@/lib/ai/embeddings'
import { generateEmbeddings } from '../embeddings/generator'
import type { ResolvedEmbeddingCredentials } from '../embeddings/types'
import type { HybridSearchResult, RetrievalOptions, ScoredChunk } from './types'

/**
 * Performs hybrid retrieval combining dense vector similarity and sparse FTS ranks.
 * Falls back to full-text search if credentials are missing or embedding fails.
 */
export async function hybridRetrieve(
  options: RetrievalOptions,
  embeddingCredentials: ResolvedEmbeddingCredentials | null,
): Promise<HybridSearchResult> {
  const topK = Math.max(1, Math.min(20, Math.floor(options.topK ?? 5)))
  const similarityThreshold = options.similarityThreshold ?? 0.7
  const collectionIds = options.collectionIds ?? (options.collectionId ? [options.collectionId] : null)

  let embeddingVector: number[] | null = null
  let usedEmbedding = false

  if (embeddingCredentials) {
    try {
      const embeddingResult = await generateEmbeddings({
        texts: [options.query],
        model: embeddingCredentials.model,
        dimensions: embeddingCredentials.dimensions,
        apiKey: embeddingCredentials.apiKey,
        baseUrl: embeddingCredentials.baseUrl,
      })

      if (embeddingResult.embeddings.length > 0 && embeddingResult.embeddings[0]) {
        embeddingVector = embeddingResult.embeddings[0]
      }
    } catch (err) {
      console.warn('[hybrid-engine] Failed to generate query embedding, degrading to FTS:', err)
    }
  }

  const seenIds = new Set<string>()
  const chunks: ScoredChunk[] = []

  if (embeddingVector) {
    usedEmbedding = true
    const { data, error } = await options.supabase.rpc('match_ai_knowledge_hybrid', {
      p_account_id: options.accountId,
      p_collection_ids: collectionIds,
      p_query_text: options.query,
      p_query_embedding: toVectorLiteral(embeddingVector),
      p_match_count: topK,
      p_similarity_thresh: similarityThreshold,
      p_rrf_k: 60,
    })

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (!row.id || seenIds.has(row.id)) continue
        seenIds.add(row.id)
        chunks.push({
          id: row.id,
          document_id: row.document_id,
          collection_id: row.collection_id ?? null,
          account_id: options.accountId,
          chunk_index: row.chunk_index,
          content: row.content,
          page_number: row.page_number ?? null,
          section_heading: row.section_heading ?? null,
          similarity:
            typeof row.rrf_score === 'number'
              ? row.rrf_score
              : typeof row.fts_rank === 'number'
                ? row.fts_rank
                : row.cosine_distance != null
                  ? 1.0 - row.cosine_distance
                  : 0,
          source_type: 'hybrid',
        })
      }
    } else if (error) {
      console.warn('[hybrid-engine] match_ai_knowledge_hybrid RPC error, falling back to FTS:', error)
      usedEmbedding = false
    }
  }

  // Fallback to FTS if embeddings were not used or hybrid RPC failed
  if (!usedEmbedding) {
    // Primary attempt using p_query (matches Postgres function definition)
    let { data, error } = await options.supabase.rpc('match_ai_knowledge_fts', {
      p_account_id: options.accountId,
      p_query: options.query,
      p_match_count: topK,
    } as unknown as Record<string, unknown>)

    // Fallback retry with p_query_text if SQL signature uses p_query_text
    if (error && (error.message?.includes('p_query') || error.code === 'PGRST202')) {
      const retry = await options.supabase.rpc('match_ai_knowledge_fts', {
        p_account_id: options.accountId,
        p_query_text: options.query,
        p_match_count: topK,
      } as unknown as Record<string, unknown>)
      data = retry.data
      error = retry.error
    }

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (!row.id || seenIds.has(row.id)) continue
        seenIds.add(row.id)
        chunks.push({
          id: row.id,
          document_id: row.document_id ?? '',
          collection_id: row.collection_id ?? null,
          account_id: options.accountId,
          chunk_index: row.chunk_index,
          content: row.content,
          page_number: row.page_number ?? null,
          section_heading: row.section_heading ?? null,
          similarity:
            typeof row.rank === 'number'
              ? row.rank
              : typeof row.fts_rank === 'number'
                ? row.fts_rank
                : 0,
          source_type: 'fts_only',
        })
      }
    }
  }

  return {
    chunks: chunks.slice(0, topK),
    query: options.query,
    topK,
    similarityThreshold,
    usedEmbedding,
    collectionId: options.collectionId ?? options.collectionIds?.[0],
  }
}
