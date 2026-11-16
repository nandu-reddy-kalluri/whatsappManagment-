import { beforeEach, describe, expect, it, vi } from 'vitest'

interface MockResponse {
  body: {
    success?: boolean
    document?: {
      id: string
      title: string
      collectionId: string | null
      format: string
      fileSizeBytes: number
      chunkCount: number
      tokenCount: number
      pageCount?: number
      status: string
    }
    error?: string
    code?: string
  }
  status: number
}

const h = vi.hoisted(() => ({
  isUnauthenticated: false,
  isForbidden: false,
  isRateLimited: false,
  currentAccountId: 'acc-1',
  currentUserId: 'user-1',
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
  getCurrentAccount: async () => ({
    supabase: mockSupabaseClient,
    accountId: h.currentAccountId,
    userId: h.currentUserId,
  }),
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

let insertedDocs: Record<string, unknown>[] = []
let insertedChunks: Record<string, unknown>[] = []
let updatedDocs: Record<string, unknown>[] = []
let uploadedFiles: Array<{ path: string; buffer: Buffer }> = []

const mockSupabaseClient = {
  from: vi.fn((table: string) => {
    if (table === 'ai_knowledge_collections') {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockImplementation(() =>
          Promise.resolve({ data: { id: 'col-valid', account_id: 'acc-1' }, error: null }),
        ),
      }
    }

    if (table === 'ai_knowledge_documents') {
      return {
        insert: vi.fn().mockImplementation((doc: Record<string, unknown>) => {
          const inserted = { id: 'doc-uuid-123', ...doc }
          insertedDocs.push(inserted)
          return {
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: inserted, error: null }),
            }),
          }
        }),
        update: vi.fn().mockImplementation((updates: Record<string, unknown>) => {
          updatedDocs.push(updates)
          return {
            eq: vi.fn().mockReturnThis(),
          }
        }),
      }
    }

    if (table === 'ai_knowledge_chunks') {
      return {
        insert: vi.fn().mockImplementation((chunks: Record<string, unknown>[]) => {
          insertedChunks.push(...chunks)
          return Promise.resolve({ error: null })
        }),
      }
    }

    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
    }
  }),
  storage: {
    from: vi.fn(() => ({
      upload: vi.fn().mockImplementation((path: string, buffer: Buffer) => {
        uploadedFiles.push({ path, buffer })
        return Promise.resolve({ data: { path }, error: null })
      }),
    })),
  },
}

describe('POST /api/ai/knowledge/upload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.isUnauthenticated = false
    h.isForbidden = false
    h.isRateLimited = false
    insertedDocs = []
    insertedChunks = []
    updatedDocs = []
    uploadedFiles = []
  })

  it('rejects unauthenticated requests with 401', async () => {
    h.isUnauthenticated = true
    const { POST } = await import('./route')

    const formData = new FormData()
    formData.append('file', new File(['hello'], 'test.txt', { type: 'text/plain' }))

    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(401)
  })

  it('rejects non-admin roles with 403', async () => {
    h.isForbidden = true
    const { POST } = await import('./route')

    const formData = new FormData()
    formData.append('file', new File(['hello'], 'test.txt', { type: 'text/plain' }))

    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(403)
  })

  it('enforces rate limits with 429', async () => {
    h.isRateLimited = true
    const { POST } = await import('./route')

    const formData = new FormData()
    formData.append('file', new File(['hello'], 'test.txt', { type: 'text/plain' }))

    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(429)
  })

  it('rejects request without file with 400', async () => {
    const { POST } = await import('./route')

    const formData = new FormData()
    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('valid document file is required')
  })

  it('rejects empty (0 byte) file with 400', async () => {
    const { POST } = await import('./route')

    const formData = new FormData()
    formData.append('file', new File([], 'empty.txt', { type: 'text/plain' }))

    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('0 bytes')
  })

  it('successfully extracts, stores, chunks, and indexes a Markdown document', async () => {
    const { POST } = await import('./route')

    const mdContent = `# User Guide\n\nWelcome to WACRM platform.\n\n## Billing\n\nInvoices are billed monthly on the 1st.`
    const formData = new FormData()
    formData.append('file', new File([mdContent], 'guide.md', { type: 'text/markdown' }))
    formData.append('title', 'Custom Guide Title')

    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(201)
    expect(res.body.success).toBe(true)
    expect(res.body.document?.title).toBe('Custom Guide Title')
    expect(res.body.document?.status).toBe('indexed')
    expect(res.body.document?.chunkCount).toBeGreaterThan(0)

    // Verify storage upload
    expect(uploadedFiles.length).toBe(1)
    expect(uploadedFiles[0].path).toContain('account-acc-1')
    expect(uploadedFiles[0].path).toContain('guide.md')

    // Verify chunks inserted with accountId isolation
    expect(insertedChunks.length).toBeGreaterThan(0)
    expect(insertedChunks[0].account_id).toBe('acc-1')
    expect(insertedChunks[0].document_id).toBe('doc-uuid-123')
  })

  it('rejects unsupported file formats cleanly', async () => {
    const { POST } = await import('./route')

    const binaryData = new Uint8Array([0x89, 0x50, 0x4e, 0x47]) // PNG
    const formData = new FormData()
    formData.append('file', new File([binaryData], 'image.png', { type: 'image/png' }))

    const req = new Request('http://localhost/api/ai/knowledge/upload', {
      method: 'POST',
      body: formData,
    })

    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('Extraction failed')
  })
})
