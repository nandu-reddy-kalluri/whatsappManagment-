import { describe, it, expect, vi, beforeEach } from 'vitest'
import { hybridRetrieve } from './hybrid-engine'
import type { ResolvedEmbeddingCredentials } from '../embeddings/types'

// Mock generateEmbeddings from generator
vi.mock('../embeddings/generator', () => ({
  generateEmbeddings: vi.fn(),
}))

import { generateEmbeddings } from '../embeddings/generator'

describe('hybridRetrieve', () => {
  const dummyCredentials: ResolvedEmbeddingCredentials = {
    apiKey: 'sk-test',
    model: 'text-embedding-3-small',
    dimensions: 1536,
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('hybrid path calls match_ai_knowledge_hybrid when credentials are present', async () => {
    vi.mocked(generateEmbeddings).mockResolvedValueOnce({
      embeddings: [new Array(1536).fill(0.05)],
      model: 'text-embedding-3-small',
      dimensions: 1536,
      totalTokens: 10,
    })

    const rpcMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'chunk-1',
          document_id: 'doc-1',
          collection_id: 'col-1',
          content: 'Hybrid result 1',
          page_number: 1,
          section_heading: 'Intro',
          rrf_score: 0.032,
        },
      ],
      error: null,
    })

    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    const result = await hybridRetrieve(
      {
        query: 'test query',
        accountId: 'acc-123',
        collectionId: 'col-1',
        supabase: fakeSupabase,
      },
      dummyCredentials,
    )

    expect(generateEmbeddings).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith(
      'match_ai_knowledge_hybrid',
      expect.objectContaining({
        p_account_id: 'acc-123',
        p_collection_ids: ['col-1'],
        p_query_text: 'test query',
        p_match_count: 5,
        p_similarity_thresh: 0.7,
        p_rrf_k: 60,
      }),
    )

    expect(result.usedEmbedding).toBe(true)
    expect(result.chunks).toHaveLength(1)
    expect(result.chunks[0]?.id).toBe('chunk-1')
    expect(result.chunks[0]?.source_type).toBe('hybrid')
    expect(result.chunks[0]?.similarity).toBe(0.032)
  })

  it('FTS fallback calls match_ai_knowledge_fts when credentials are null', async () => {
    const rpcMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'chunk-fts-1',
          content: 'FTS text match',
          rank: 0.85,
        },
      ],
      error: null,
    })

    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    const result = await hybridRetrieve(
      {
        query: 'search keywords',
        accountId: 'acc-123',
        supabase: fakeSupabase,
      },
      null,
    )

    expect(generateEmbeddings).not.toHaveBeenCalled()
    expect(rpcMock).toHaveBeenCalledWith(
      'match_ai_knowledge_fts',
      expect.objectContaining({
        p_account_id: 'acc-123',
        p_query_text: 'search keywords',
        p_match_count: 5,
      }),
    )

    expect(result.usedEmbedding).toBe(false)
    expect(result.chunks).toHaveLength(1)
    expect(result.chunks[0]?.id).toBe('chunk-fts-1')
    expect(result.chunks[0]?.source_type).toBe('fts_only')
    expect(result.chunks[0]?.similarity).toBe(0.85)
  })

  it('FTS fallback is triggered when generateEmbeddings fails', async () => {
    vi.mocked(generateEmbeddings).mockRejectedValueOnce(new Error('Embedding provider unreachable'))

    const rpcMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'chunk-fts-fallback',
          content: 'Fallback content',
          rank: 0.5,
        },
      ],
      error: null,
    })

    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    const result = await hybridRetrieve(
      {
        query: 'failing embedding query',
        accountId: 'acc-123',
        supabase: fakeSupabase,
      },
      dummyCredentials,
    )

    expect(rpcMock).toHaveBeenCalledWith(
      'match_ai_knowledge_fts',
      expect.objectContaining({
        p_account_id: 'acc-123',
        p_query_text: 'failing embedding query',
        p_match_count: 5,
      }),
    )

    expect(result.usedEmbedding).toBe(false)
    expect(result.chunks).toHaveLength(1)
    expect(result.chunks[0]?.id).toBe('chunk-fts-fallback')
  })

  it('propagates custom similarityThreshold to hybrid search RPC', async () => {
    vi.mocked(generateEmbeddings).mockResolvedValueOnce({
      embeddings: [new Array(1536).fill(0.1)],
      model: 'text-embedding-3-small',
      dimensions: 1536,
      totalTokens: 5,
    })

    const rpcMock = vi.fn().mockResolvedValue({
      data: [],
      error: null,
    })

    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    const result = await hybridRetrieve(
      {
        query: 'strict search',
        accountId: 'acc-123',
        similarityThreshold: 0.88,
        supabase: fakeSupabase,
      },
      dummyCredentials,
    )

    expect(rpcMock).toHaveBeenCalledWith(
      'match_ai_knowledge_hybrid',
      expect.objectContaining({
        p_similarity_thresh: 0.88,
      }),
    )
    expect(result.similarityThreshold).toBe(0.88)
  })

  it('clamps topK between 1 and 20 (clamping low values < 1 to 1 and > 20 to 20)', async () => {
    const rpcMock = vi.fn().mockResolvedValue({ data: [], error: null })
    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    // Test clamped to 1 when topK is negative or zero
    const resultLow = await hybridRetrieve(
      {
        query: 'query',
        accountId: 'acc-1',
        topK: -10,
        supabase: fakeSupabase,
      },
      null,
    )
    expect(resultLow.topK).toBe(1)
    expect(rpcMock).toHaveBeenLastCalledWith(
      'match_ai_knowledge_fts',
      expect.objectContaining({ p_match_count: 1 }),
    )

    // Test clamped to 20 when topK is 100
    const resultHigh = await hybridRetrieve(
      {
        query: 'query',
        accountId: 'acc-1',
        topK: 100,
        supabase: fakeSupabase,
      },
      null,
    )
    expect(resultHigh.topK).toBe(20)
    expect(rpcMock).toHaveBeenLastCalledWith(
      'match_ai_knowledge_fts',
      expect.objectContaining({ p_match_count: 20 }),
    )
  })

  it('deduplicates results by chunk id', async () => {
    vi.mocked(generateEmbeddings).mockResolvedValueOnce({
      embeddings: [new Array(1536).fill(0.1)],
      model: 'text-embedding-3-small',
      dimensions: 1536,
      totalTokens: 5,
    })

    // Simulate RPC returning duplicate chunk id
    const rpcMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'dup-id',
          document_id: 'doc-1',
          content: 'Duplicate chunk text',
          rrf_score: 0.03,
        },
        {
          id: 'dup-id',
          document_id: 'doc-1',
          content: 'Duplicate chunk text again',
          rrf_score: 0.028,
        },
        {
          id: 'unique-id',
          document_id: 'doc-2',
          content: 'Unique text',
          rrf_score: 0.015,
        },
      ],
      error: null,
    })

    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    const result = await hybridRetrieve(
      {
        query: 'test duplicates',
        accountId: 'acc-123',
        supabase: fakeSupabase,
      },
      dummyCredentials,
    )

    expect(result.chunks).toHaveLength(2)
    expect(result.chunks.map((c) => c.id)).toEqual(['dup-id', 'unique-id'])
  })

  it('supports collectionIds array parameter when provided', async () => {
    vi.mocked(generateEmbeddings).mockResolvedValueOnce({
      embeddings: [new Array(1536).fill(0.1)],
      model: 'text-embedding-3-small',
      dimensions: 1536,
      totalTokens: 5,
    })

    const rpcMock = vi.fn().mockResolvedValue({ data: [], error: null })
    const fakeSupabase = { rpc: rpcMock } as unknown as import('@supabase/supabase-js').SupabaseClient

    await hybridRetrieve(
      {
        query: 'multi collection query',
        accountId: 'acc-123',
        collectionIds: ['col-a', 'col-b'],
        supabase: fakeSupabase,
      },
      dummyCredentials,
    )

    expect(rpcMock).toHaveBeenCalledWith(
      'match_ai_knowledge_hybrid',
      expect.objectContaining({
        p_collection_ids: ['col-a', 'col-b'],
      }),
    )
  })
})
