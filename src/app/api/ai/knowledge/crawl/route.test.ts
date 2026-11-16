import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'
import { SSRFAttemptBlockedError } from '@/lib/ai/runtime/types'

const jsonOf = (res: unknown): Record<string, unknown> =>
  (res as { body: Record<string, unknown> }).body

const h = vi.hoisted(() => ({
  isUnauthenticated: false,
  isForbidden: false,
  isRateLimited: false,
  currentAccountId: 'acc-1',
  currentUserId: 'user-1',
  mockCollections: [] as Array<{ id: string; account_id: string }>,
  mockDocuments: [] as Record<string, unknown>[],
  crawlUrlMock: vi.fn(),
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  UnauthorizedError: class UnauthorizedError extends Error {
    readonly status = 401
    constructor(msg = 'Unauthorized') {
      super(msg)
      this.name = 'UnauthorizedError'
    }
  },
  ForbiddenError: class ForbiddenError extends Error {
    readonly status = 403
    constructor(msg = 'Forbidden') {
      super(msg)
      this.name = 'ForbiddenError'
    }
  },
  requireRole: async () => {
    if (h.isUnauthenticated) {
      const { UnauthorizedError } = await import('@/lib/auth/account')
      throw new UnauthorizedError()
    }
    if (h.isForbidden) {
      const { ForbiddenError } = await import('@/lib/auth/account')
      throw new ForbiddenError()
    }
    return {
      supabase: mockSupabaseClient,
      accountId: h.currentAccountId,
      userId: h.currentUserId,
    }
  },
  toErrorResponse: (err: unknown) => {
    const status = (err as { status?: number })?.status ?? 500
    const message = err instanceof Error ? err.message : 'Internal Server Error'
    return { body: { error: message }, status }
  },
}))

vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: { adminAction: { limit: 10, windowMs: 60000 } },
  checkRateLimit: () => ({
    success: !h.isRateLimited,
    limit: 10,
    remaining: h.isRateLimited ? 0 : 9,
    reset: Date.now() + 60000,
  }),
  rateLimitResponse: () => ({
    body: { error: 'Too many requests' },
    status: 429,
  }),
}))

vi.mock('@/lib/ai/rag/crawler/crawler', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/rag/crawler/crawler')>(
    '@/lib/ai/rag/crawler/crawler',
  )
  return {
    ...actual,
    crawlUrl: (...args: unknown[]) => h.crawlUrlMock(...args),
  }
})

let insertedDocs: Record<string, unknown>[] = []
let updatedDocs: Record<string, unknown>[] = []

const mockSupabaseClient = {
  from: (table: string) => ({
    select: () => ({
      eq: (col1: string, val1: string) => ({
        eq: (col2: string, val2: string) => ({
          maybeSingle: async () => {
            if (table === 'ai_knowledge_collections') {
              const found = h.mockCollections.find(
                (c) => c.id === val1 && c.account_id === val2,
              )
              return { data: found ?? null, error: null }
            }
            if (table === 'ai_knowledge_documents') {
              const found = h.mockDocuments.find(
                (d) => d[col1] === val1 && d[col2] === val2,
              )
              return { data: found ?? null, error: null }
            }
            return { data: null, error: null }
          },
        }),
      }),
    }),
    insert: (row: Record<string, unknown>) => {
      insertedDocs.push(row)
      return { error: null }
    },
    update: (row: Record<string, unknown>) => ({
      eq: (col1: string, val1: string) => ({
        eq: () => {
          updatedDocs.push({ ...row, [col1]: val1 })
          return { error: null }
        },
      }),
    }),
  }),
}

describe('POST /api/ai/knowledge/crawl', () => {
  const validPayload = {
    url: 'https://example.com/knowledge-hub',
    collectionId: 'a0000000-0000-4000-a000-000000000001',
  }

  beforeEach(() => {
    h.isUnauthenticated = false
    h.isForbidden = false
    h.isRateLimited = false
    h.mockCollections = [{ id: validPayload.collectionId, account_id: 'acc-1' }]
    h.mockDocuments = []
    h.crawlUrlMock.mockReset()
    insertedDocs = []
    updatedDocs = []
  })

  it('returns 401 when unauthenticated', async () => {
    h.isUnauthenticated = true
    const res = await POST(new Request('http://localhost', { method: 'POST' }))
    expect(res.status).toBe(401)
  })

  it('returns 403 when user is not admin', async () => {
    h.isForbidden = true
    const res = await POST(new Request('http://localhost', { method: 'POST' }))
    expect(res.status).toBe(403)
  })

  it('returns 400 when body fails Zod schema validation', async () => {
    const res = await POST(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'not-a-url', collectionId: 'invalid-uuid' }),
      }),
    )
    expect(res.status).toBe(400)
    expect(jsonOf(res).error).toBe('Validation failed')
  })

  it('returns 404 when collection does not belong to tenant', async () => {
    h.mockCollections = []
    const res = await POST(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validPayload),
      }),
    )
    expect(res.status).toBe(404)
    expect(jsonOf(res).error).toContain('Specified knowledge collection does not exist')
  })

  it('returns 400 when target URL triggers SSRFAttemptBlockedError', async () => {
    h.crawlUrlMock.mockRejectedValueOnce(
      new SSRFAttemptBlockedError('http://127.0.0.1/admin', 'Private IP range blocked'),
    )

    const res = await POST(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validPayload),
      }),
    )

    expect(res.status).toBe(400)
    expect(jsonOf(res).code).toBe('ssrf_blocked')
  })

  it('returns 200 when crawler detects unchanged content via ETag or SHA-256', async () => {
    h.crawlUrlMock.mockResolvedValueOnce({
      skipped: true,
      skipReason: 'etag_match',
      statusCode: 304,
    })

    const res = await POST(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validPayload),
      }),
    )

    expect(res.status).toBe(200)
    expect(jsonOf(res).skipped).toBe(true)
    expect(jsonOf(res).reason).toBe('etag_match')
  })

  it('returns 201 and persists document record on successful crawl', async () => {
    h.crawlUrlMock.mockResolvedValueOnce({
      url: validPayload.url,
      finalUrl: validPayload.url,
      title: 'Crawled Knowledge',
      content: 'Clean extracted knowledge base text',
      contentHash: 'hash-abc-123',
      etag: '"etag-xyz"',
      statusCode: 200,
      skipped: false,
      crawledAt: new Date().toISOString(),
    })

    const res = await POST(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validPayload),
      }),
    )

    expect(res.status).toBe(201)
    expect(jsonOf(res).success).toBe(true)
    expect(insertedDocs.length).toBe(1)
    expect(insertedDocs[0].source_type).toBe('crawl')
    expect(insertedDocs[0].file_type).toBe('text/html')
    expect(insertedDocs[0].content_hash).toBe('hash-abc-123')
    expect(insertedDocs[0].status).toBe('pending')
  })
})

