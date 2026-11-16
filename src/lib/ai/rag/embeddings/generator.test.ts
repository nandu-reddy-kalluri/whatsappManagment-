import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateEmbeddings,
  generateEmbeddingsWithFallback,
  resolveEmbeddingCredentials,
} from './generator'
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  EmbeddingDimensionMismatchError,
  EmbeddingRateLimitError,
} from './types'

// Mock dependencies for resolveEmbeddingCredentials
vi.mock('@/lib/ai/config', () => ({
  loadAiConfig: vi.fn(),
  loadEmbeddingsKey: vi.fn(),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn((val: string) => `decrypted_${val}`),
}))

import { loadAiConfig, loadEmbeddingsKey } from '@/lib/ai/config'

describe('generateEmbeddings', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('batches requests of more than 96 items correctly (200 items -> 3 batches)', async () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock

    // Prepare 200 items
    const texts = Array.from({ length: 200 }, (_, i) => `text ${i}`)

    // Mock fetch responses for 3 batches (96, 96, 8)
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: Array.from({ length: 96 }, (_, i) => ({
            index: i,
            embedding: new Array(1536).fill(0.1),
          })),
          usage: { total_tokens: 960 },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: Array.from({ length: 96 }, (_, i) => ({
            index: i,
            embedding: new Array(1536).fill(0.2),
          })),
          usage: { total_tokens: 960 },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: Array.from({ length: 8 }, (_, i) => ({
            index: i,
            embedding: new Array(1536).fill(0.3),
          })),
          usage: { total_tokens: 80 },
        }),
      })

    const result = await generateEmbeddings({
      texts,
      model: DEFAULT_EMBEDDING_MODEL,
      dimensions: 1536,
      apiKey: 'test-key',
    })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(result.embeddings).toHaveLength(200)
    expect(result.totalTokens).toBe(2000)
    expect(result.embeddings[0]?.[0]).toBe(0.1)
    expect(result.embeddings[100]?.[0]).toBe(0.2)
    expect(result.embeddings[199]?.[0]).toBe(0.3)
  })

  it('preserves order when returned indexes are scrambled', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { index: 2, embedding: new Array(1536).fill(3) },
          { index: 0, embedding: new Array(1536).fill(1) },
          { index: 1, embedding: new Array(1536).fill(2) },
        ],
        usage: { total_tokens: 30 },
      }),
    })
    globalThis.fetch = fetchMock

    const result = await generateEmbeddings({
      texts: ['first', 'second', 'third'],
      model: DEFAULT_EMBEDDING_MODEL,
      dimensions: 1536,
      apiKey: 'test-key',
    })

    expect(result.embeddings).toHaveLength(3)
    expect(result.embeddings[0]?.[0]).toBe(1)
    expect(result.embeddings[1]?.[0]).toBe(2)
    expect(result.embeddings[2]?.[0]).toBe(3)
  })

  it('throws EmbeddingDimensionMismatchError when model returns mismatched dimensions', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ index: 0, embedding: new Array(768).fill(0.5) }],
      }),
    })
    globalThis.fetch = fetchMock

    await expect(
      generateEmbeddings({
        texts: ['test text'],
        model: 'text-embedding-3-small',
        dimensions: 1536,
        apiKey: 'test-key',
      }),
    ).rejects.toThrow(EmbeddingDimensionMismatchError)

    try {
      await generateEmbeddings({
        texts: ['test text'],
        model: 'text-embedding-3-small',
        dimensions: 1536,
        apiKey: 'test-key',
      })
    } catch (err) {
      expect(err).toBeInstanceOf(EmbeddingDimensionMismatchError)
      const mismatch = err as EmbeddingDimensionMismatchError
      expect(mismatch.expected).toBe(1536)
      expect(mismatch.actual).toBe(768)
      expect(mismatch.code).toBe('dimension_mismatch')
      expect(mismatch.message).toContain('Never zero-pad')
    }
  })

  it('retries on HTTP 429 with backoff and succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ 'retry-after': '0' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ index: 0, embedding: new Array(1536).fill(0.9) }],
          usage: { total_tokens: 15 },
        }),
      })
    globalThis.fetch = fetchMock

    const result = await generateEmbeddings({
      texts: ['retry text'],
      model: DEFAULT_EMBEDDING_MODEL,
      dimensions: 1536,
      apiKey: 'test-key',
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.embeddings).toHaveLength(1)
    expect(result.embeddings[0]?.[0]).toBe(0.9)
  })

  it('throws EmbeddingRateLimitError when retries are exhausted on 429', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ 'retry-after': '0' }),
    })
    globalThis.fetch = fetchMock

    await expect(
      generateEmbeddings({
        texts: ['rate limited'],
        model: DEFAULT_EMBEDDING_MODEL,
        dimensions: 1536,
        apiKey: 'test-key',
      }),
    ).rejects.toThrow(EmbeddingRateLimitError)
  })

  it('handles empty input list without calling fetch', async () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock

    const result = await generateEmbeddings({
      texts: [],
      model: DEFAULT_EMBEDDING_MODEL,
      dimensions: 1536,
      apiKey: 'test-key',
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.embeddings).toEqual([])
    expect(result.totalTokens).toBe(0)
  })
})

describe('generateEmbeddingsWithFallback', () => {
  it('returns array of nulls when request is null', async () => {
    const result = await generateEmbeddingsWithFallback(null, 4)
    expect(result).toHaveLength(4)
    expect(result).toEqual([null, null, null, null])
  })

  it('delegates to generateEmbeddings when request is present', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ index: 0, embedding: new Array(1536).fill(0.42) }],
      }),
    })

    const result = await generateEmbeddingsWithFallback(
      {
        texts: ['hello'],
        model: DEFAULT_EMBEDDING_MODEL,
        dimensions: 1536,
        apiKey: 'test-key',
      },
      1,
    )

    expect(result).toHaveLength(1)
    expect(result[0]?.[0]).toBe(0.42)
    globalThis.fetch = originalFetch
  })
})

describe('resolveEmbeddingCredentials', () => {
  const originalEnv = process.env.OPENAI_API_KEY

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY
    vi.clearAllMocks()
  })

  afterEach(() => {
    if (originalEnv) {
      process.env.OPENAI_API_KEY = originalEnv
    } else {
      delete process.env.OPENAI_API_KEY
    }
  })

  it('resolves Tier 1 credentials from ai_configs embeddings_api_key', async () => {
    vi.mocked(loadAiConfig).mockResolvedValueOnce({
      embeddingsApiKey: 'ai_config_tier1_key',
      baseUrl: 'https://custom.openai.endpoint',
      provider: 'openai',
      model: 'gpt-4o',
      apiKey: 'key',
      isActive: true,
      autoReplyEnabled: false,
      autoReplyMaxPerConversation: 3,
      handoffAgentId: null,
      systemPrompt: null,
    } as unknown as import('@/lib/ai/types').AiConfig)

    const fakeSupabase = {} as unknown as import('@supabase/supabase-js').SupabaseClient
    const creds = await resolveEmbeddingCredentials(fakeSupabase, 'acc-1')

    expect(creds).toEqual({
      apiKey: 'ai_config_tier1_key',
      baseUrl: 'https://custom.openai.endpoint',
      model: DEFAULT_EMBEDDING_MODEL,
      dimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    })
  })

  it('resolves Tier 2 credentials from ai_providers and ai_provider_credentials', async () => {
    vi.mocked(loadAiConfig).mockResolvedValueOnce(null)
    vi.mocked(loadEmbeddingsKey).mockResolvedValueOnce({ key: null, corrupt: false })

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'ai_providers') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: 'provider-123', base_url: 'https://provider.api', is_enabled: true },
              error: null,
            }),
          }
        }
        if (table === 'ai_provider_credentials') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { encrypted_api_key: 'enc_secret_key' },
              error: null,
            }),
          }
        }
        return {}
      }),
    } as unknown as import('@supabase/supabase-js').SupabaseClient

    const creds = await resolveEmbeddingCredentials(fakeSupabase, 'acc-1', {
      embedding_provider: 'openai',
      embedding_model: 'custom-embed',
      embedding_dimensions: 512,
    })

    expect(creds).toEqual({
      apiKey: 'decrypted_enc_secret_key',
      baseUrl: 'https://provider.api',
      model: 'custom-embed',
      dimensions: 512,
    })
  })

  it('resolves Tier 3 credentials from process.env.OPENAI_API_KEY', async () => {
    vi.mocked(loadAiConfig).mockResolvedValueOnce(null)
    vi.mocked(loadEmbeddingsKey).mockResolvedValueOnce({ key: null, corrupt: false })

    const fakeSupabase = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    } as unknown as import('@supabase/supabase-js').SupabaseClient

    process.env.OPENAI_API_KEY = 'env_secret_key'

    const creds = await resolveEmbeddingCredentials(fakeSupabase, 'acc-1')

    expect(creds).toEqual({
      apiKey: 'env_secret_key',
      baseUrl: undefined,
      model: DEFAULT_EMBEDDING_MODEL,
      dimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    })
  })

  it('returns null gracefully when no credentials are configured anywhere', async () => {
    vi.mocked(loadAiConfig).mockResolvedValueOnce(null)
    vi.mocked(loadEmbeddingsKey).mockResolvedValueOnce({ key: null, corrupt: false })

    const fakeSupabase = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    } as unknown as import('@supabase/supabase-js').SupabaseClient

    const creds = await resolveEmbeddingCredentials(fakeSupabase, 'acc-1')
    expect(creds).toBeNull()
  })
})
