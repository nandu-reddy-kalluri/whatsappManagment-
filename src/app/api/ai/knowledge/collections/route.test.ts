import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KnowledgeCollection } from '@/lib/ai/rag/collections/types'

interface MockResponse {
  body: {
    collections?: KnowledgeCollection[]
    collection?: KnowledgeCollection
    error?: string
    details?: unknown[]
    success?: boolean
  }
  status: number
}

const h = vi.hoisted(() => ({
  isUnauthenticated: false,
  isRateLimited: false,
  currentUserRole: 'admin' as 'admin' | 'owner' | 'agent' | 'viewer',
  currentAccountId: 'acc-1',
  currentUserId: 'user-1',
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      body,
      status: init?.status ?? 200,
      headers: init?.headers,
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
  requireRole: async (minRole: string) => {
    if (h.isUnauthenticated) {
      const { UnauthorizedError } = await import('@/lib/auth/account')
      throw new UnauthorizedError()
    }
    const roles = ['viewer', 'agent', 'admin', 'owner']
    const userRoleIndex = roles.indexOf(h.currentUserRole)
    const minRoleIndex = roles.indexOf(minRole)
    if (userRoleIndex < minRoleIndex) {
      const { ForbiddenError } = await import('@/lib/auth/account')
      throw new ForbiddenError(`Requires ${minRole}`)
    }

    return {
      accountId: h.currentAccountId,
      userId: h.currentUserId,
      role: h.currentUserRole,
      supabase: {} as unknown as import('@supabase/supabase-js').SupabaseClient,
    }
  },
  toErrorResponse: (err: unknown) => {
    const error = err as { status?: number; message?: string }
    return {
      body: { error: error.message || 'Internal server error' },
      status: error.status || 500,
    }
  },
}))

vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: { publicApi: {}, adminAction: {} },
  checkRateLimit: () => ({ success: !h.isRateLimited, remaining: 10, reset: 0 }),
  rateLimitResponse: () => ({ body: { error: 'Too many requests' }, status: 429 }),
}))

// Mock Collections Service
vi.mock('@/lib/ai/rag/collections/service', () => ({
  listCollections: vi.fn(async (_sb, accountId: string) => [
    {
      id: 'col-1',
      account_id: accountId,
      name: 'General FAQ',
      description: 'Frequently asked customer questions',
      embedding_provider: 'openai',
      embedding_model: 'text-embedding-3-small',
      embedding_dimensions: 1536,
      is_default: true,
      document_count: 5,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ]),
  getCollection: vi.fn(async (_sb, accountId: string, id: string) => {
    if (id === 'non-existent') return null
    return {
      id,
      account_id: accountId,
      name: 'Product Manual',
      description: 'Technical manuals and guides',
      embedding_provider: 'openai',
      embedding_model: 'text-embedding-3-small',
      embedding_dimensions: 1536,
      is_default: false,
      document_count: 3,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
  }),
  createCollection: vi.fn(async (_sb, accountId: string, input) => ({
    id: 'col-created',
    account_id: accountId,
    name: input.name,
    description: input.description ?? null,
    embedding_provider: input.embedding_provider ?? 'openai',
    embedding_model: input.embedding_model ?? 'text-embedding-3-small',
    embedding_dimensions: input.embedding_dimensions ?? 1536,
    is_default: input.is_default ?? false,
    document_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  })),
  updateCollection: vi.fn(async (_sb, accountId: string, id: string, input) => {
    if (id === 'non-existent') {
      throw new Error('Collection not found')
    }
    return {
      id,
      account_id: accountId,
      name: input.name || 'Updated Collection',
      description: input.description ?? null,
      embedding_provider: 'openai',
      embedding_model: 'text-embedding-3-small',
      embedding_dimensions: 1536,
      is_default: input.is_default ?? false,
      document_count: 3,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
  }),
  deleteCollection: vi.fn(async (_sb, _accountId: string, id: string) => {
    if (id === 'non-existent') {
      throw new Error('Collection not found')
    }
  }),
}))

import { GET as getCollectionsList, POST as createCollectionRoute } from './route'
import {
  GET as getCollectionDetail,
  PATCH as patchCollectionRoute,
  DELETE as deleteCollectionRoute,
} from './[id]/route'

describe('AI Knowledge Base Collections API Routes (Plan 05-02)', () => {
  beforeEach(() => {
    h.isUnauthenticated = false
    h.isRateLimited = false
    h.currentUserRole = 'admin'
    h.currentAccountId = 'acc-1'
    h.currentUserId = 'user-1'
    vi.clearAllMocks()
  })

  describe('GET /api/ai/knowledge/collections', () => {
    it('returns 401 when unauthenticated', async () => {
      h.isUnauthenticated = true
      const req = new Request('https://app.test/api/ai/knowledge/collections')
      const res = (await getCollectionsList(req)) as unknown as MockResponse
      expect(res.status).toBe(401)
    })

    it('returns 200 with collections when user is agent', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('https://app.test/api/ai/knowledge/collections')
      const res = (await getCollectionsList(req)) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.collections).toHaveLength(1)
      expect(res.body.collections?.[0].name).toBe('General FAQ')
    })

    it('returns 403 when user is viewer', async () => {
      h.currentUserRole = 'viewer'
      const req = new Request('https://app.test/api/ai/knowledge/collections')
      const res = (await getCollectionsList(req)) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('supports custom tenant resolution via x-account-id header', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections', {
        headers: { 'x-account-id': 'acc-custom' },
      })
      const res = (await getCollectionsList(req)) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.collections?.[0].account_id).toBe('acc-custom')
    })
  })

  describe('POST /api/ai/knowledge/collections', () => {
    it('returns 403 when user is agent (non-admin)', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('https://app.test/api/ai/knowledge/collections', {
        method: 'POST',
        body: JSON.stringify({ name: 'Policies' }),
      })
      const res = (await createCollectionRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('returns 201 when called by admin with valid body', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Support Guides',
          description: 'Tier 1 troubleshooting documents',
          is_default: true,
        }),
      })
      const res = (await createCollectionRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(201)
      expect(res.body.collection?.name).toBe('Support Guides')
      expect(res.body.collection?.is_default).toBe(true)
    })

    it('returns 400 when body has empty or missing name', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections', {
        method: 'POST',
        body: JSON.stringify({ name: '   ' }),
      })
      const res = (await createCollectionRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('Collection name is required')
    })

    it('returns 400 when body is invalid JSON', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections', {
        method: 'POST',
        body: 'invalid-json',
      })
      const res = (await createCollectionRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('Invalid JSON request body')
    })
  })

  describe('GET /api/ai/knowledge/collections/[id]', () => {
    it('returns 404 when collection not found', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections/non-existent')
      const res = (await getCollectionDetail(req, {
        params: Promise.resolve({ id: 'non-existent' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(404)
      expect(res.body.error).toBe('Collection not found')
    })

    it('returns 200 with collection details when found', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections/col-1')
      const res = (await getCollectionDetail(req, {
        params: Promise.resolve({ id: 'col-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.collection?.name).toBe('Product Manual')
      expect(res.body.collection?.document_count).toBe(3)
    })
  })

  describe('PATCH /api/ai/knowledge/collections/[id]', () => {
    it('returns 403 when user is agent', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('https://app.test/api/ai/knowledge/collections/col-1', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'New Title' }),
      })
      const res = (await patchCollectionRoute(req, {
        params: Promise.resolve({ id: 'col-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('returns 200 and updates collection when admin', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections/col-1', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Renamed Manuals' }),
      })
      const res = (await patchCollectionRoute(req, {
        params: Promise.resolve({ id: 'col-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.collection?.name).toBe('Renamed Manuals')
    })

    it('returns 404 when collection does not exist', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections/non-existent', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Missing' }),
      })
      const res = (await patchCollectionRoute(req, {
        params: Promise.resolve({ id: 'non-existent' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(404)
      expect(res.body.error).toBe('Collection not found')
    })
  })

  describe('DELETE /api/ai/knowledge/collections/[id]', () => {
    it('returns 403 when user is agent', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('https://app.test/api/ai/knowledge/collections/col-1', {
        method: 'DELETE',
      })
      const res = (await deleteCollectionRoute(req, {
        params: Promise.resolve({ id: 'col-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('returns 200 with success when deleted by admin', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections/col-1', {
        method: 'DELETE',
      })
      const res = (await deleteCollectionRoute(req, {
        params: Promise.resolve({ id: 'col-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
    })

    it('returns 404 when collection to delete is not found', async () => {
      const req = new Request('https://app.test/api/ai/knowledge/collections/non-existent', {
        method: 'DELETE',
      })
      const res = (await deleteCollectionRoute(req, {
        params: Promise.resolve({ id: 'non-existent' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(404)
      expect(res.body.error).toBe('Collection not found')
    })
  })
})
