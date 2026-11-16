import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentWithVersion, AgentVersion, AgentTemplate } from '@/lib/ai/agents/types'

interface MockResponse {
  body: {
    agents?: AgentWithVersion[]
    agent?: AgentWithVersion
    versions?: AgentVersion[]
    templates?: AgentTemplate[]
    total?: number
    error?: string
    details?: string[]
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
  getCurrentAccount: async () => {
    if (h.isUnauthenticated) {
      const { UnauthorizedError } = await import('@/lib/auth/account')
      throw new UnauthorizedError()
    }
    const mockSupabase = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
    } as unknown as SupabaseClient

    return {
      accountId: h.currentAccountId,
      userId: h.currentUserId,
      role: h.currentUserRole,
      supabase: mockSupabase,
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
    const mockSupabase = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
    } as unknown as SupabaseClient

    return {
      accountId: h.currentAccountId,
      userId: h.currentUserId,
      role: h.currentUserRole,
      supabase: mockSupabase,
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
  RATE_LIMITS: { publicApi: {} },
  checkRateLimit: () => ({ success: !h.isRateLimited, remaining: 10, reset: 0 }),
  rateLimitResponse: () => ({ body: { error: 'Too many requests' }, status: 429 }),
}))

// Mock Agent Service
vi.mock('@/lib/ai/agents/service', () => ({
  listAgents: vi.fn(async () => ({
    agents: [
      {
        id: 'ag-1',
        accountId: 'acc-1',
        name: 'Support Agent',
        description: 'Customer service',
        avatarUrl: null,
        category: 'support',
        status: 'active',
        currentVersionId: 'v-1',
        createdBy: 'user-1',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        currentVersion: {
          id: 'v-1',
          accountId: 'acc-1',
          agentId: 'ag-1',
          versionNumber: 1,
          systemPrompt: 'You are support.',
          modelId: 'gpt-4o',
          temperature: 0.7,
          maxTokens: 1024,
          responseLanguage: 'auto',
          memoryType: 'conversation',
          toolsConfig: [],
          changeSummary: 'Initial version',
          createdBy: 'user-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
      },
    ],
    total: 1,
  })),
  getAgent: vi.fn(async (_sb, _acc, id: string) => {
    if (id === 'non-existent') return null
    return {
      agent: {
        id,
        accountId: 'acc-1',
        name: 'Detailed Agent',
        description: 'Testing details',
        avatarUrl: null,
        category: 'support',
        status: 'active',
        currentVersionId: 'v-1',
        createdBy: 'user-1',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        currentVersion: {
          id: 'v-1',
          accountId: 'acc-1',
          agentId: id,
          versionNumber: 1,
          systemPrompt: 'Detailed prompt.',
          modelId: 'gpt-4o',
          temperature: 0.7,
          maxTokens: 1024,
          responseLanguage: 'auto',
          memoryType: 'conversation',
          toolsConfig: [],
          changeSummary: 'Initial version',
          createdBy: 'user-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
      },
      versions: [
        {
          id: 'v-1',
          accountId: 'acc-1',
          agentId: id,
          versionNumber: 1,
          systemPrompt: 'Detailed prompt.',
          modelId: 'gpt-4o',
          temperature: 0.7,
          maxTokens: 1024,
          responseLanguage: 'auto',
          memoryType: 'conversation',
          toolsConfig: [],
          changeSummary: 'Initial version',
          createdBy: 'user-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    }
  }),
  createAgent: vi.fn(async (_sb, accountId, userId, input) => ({
    id: 'ag-created',
    accountId,
    name: input.name,
    description: input.description || null,
    avatarUrl: input.avatarUrl || null,
    category: input.category || 'custom',
    status: input.status || 'draft',
    currentVersionId: 'v-created-1',
    createdBy: userId,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    currentVersion: {
      id: 'v-created-1',
      accountId,
      agentId: 'ag-created',
      versionNumber: 1,
      systemPrompt: input.systemPrompt,
      modelId: input.modelId,
      temperature: input.temperature ?? 0.7,
      maxTokens: input.maxTokens ?? 1024,
      responseLanguage: input.responseLanguage || 'auto',
      memoryType: input.memoryType || 'conversation',
      toolsConfig: input.toolsConfig || [],
      changeSummary: 'Initial version',
      createdBy: userId,
      createdAt: '2026-01-01T00:00:00Z',
    },
    totalVersionsCount: 1,
  })),
  updateAgent: vi.fn(async (_sb, accountId, _userId, id, input) => {
    if (id === 'non-existent') throw new Error('Agent not found')
    const isExecutionChange = Boolean(input.systemPrompt || input.temperature !== undefined)
    const versionNum = isExecutionChange ? 2 : 1
    return {
      id,
      accountId,
      name: input.name || 'Updated Agent',
      description: input.description || null,
      avatarUrl: null,
      category: input.category || 'support',
      status: input.status || 'active',
      currentVersionId: `v-${versionNum}`,
      createdBy: 'user-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      currentVersion: {
        id: `v-${versionNum}`,
        accountId,
        agentId: id,
        versionNumber: versionNum,
        systemPrompt: input.systemPrompt || 'Prompt',
        modelId: input.modelId || 'gpt-4o',
        temperature: input.temperature ?? 0.7,
        maxTokens: input.maxTokens ?? 1024,
        responseLanguage: input.responseLanguage || 'auto',
        memoryType: input.memoryType || 'conversation',
        toolsConfig: input.toolsConfig || [],
        changeSummary: isExecutionChange ? 'Updated prompt' : 'Initial version',
        createdBy: 'user-1',
        createdAt: '2026-01-01T00:00:00Z',
      },
    }
  }),
  deleteAgent: vi.fn(async () => {}),
  duplicateAgent: vi.fn(async (_sb, accountId, userId, id) => {
    if (id === 'non-existent') throw new Error('Agent or version not found for duplication')
    return {
      id: 'ag-copy',
      accountId,
      name: '[Copy] Detailed Agent',
      description: 'Testing details',
      avatarUrl: null,
      category: 'support',
      status: 'draft',
      currentVersionId: 'v-copy-1',
      createdBy: userId,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      currentVersion: {
        id: 'v-copy-1',
        accountId,
        agentId: 'ag-copy',
        versionNumber: 1,
        systemPrompt: 'Detailed prompt.',
        modelId: 'gpt-4o',
        temperature: 0.7,
        maxTokens: 1024,
        responseLanguage: 'auto',
        memoryType: 'conversation',
        toolsConfig: [],
        changeSummary: 'Cloned from Detailed Agent',
        createdBy: userId,
        createdAt: '2026-01-01T00:00:00Z',
      },
      totalVersionsCount: 1,
    }
  }),
  validateAgentConfig: (input: Record<string, unknown>) => {
    const errors: string[] = []
    if (!input.name || typeof input.name !== 'string' || !input.name.trim()) {
      errors.push('Agent name is required')
    }
    if (!input.systemPrompt || typeof input.systemPrompt !== 'string' || !input.systemPrompt.trim()) {
      errors.push('System prompt is required')
    }
    if (!input.modelId || typeof input.modelId !== 'string' || !input.modelId.trim()) {
      errors.push('Model selection is required')
    }
    return { valid: errors.length === 0, errors, warnings: [] }
  },
}))

vi.mock('@/lib/ai/models/catalog', () => ({
  listCatalogModels: vi.fn(async () => [
    {
      id: 'gpt-4o',
      providerKey: 'openai',
      modelName: 'GPT-4o',
      category: 'general_chat',
      contextWindow: 128000,
      maxOutputTokens: 4096,
      supportsTools: true,
      supportsVision: true,
      supportsStreaming: true,
      supportsStructuredOutput: true,
      isConnected: true,
      pricing: null,
    },
  ]),
}))

import { GET as getAgentsList, POST as createAgentRoute } from './route'
import {
  GET as getAgentDetail,
  PATCH as patchAgentRoute,
  DELETE as deleteAgentRoute,
} from './[id]/route'
import { POST as duplicateAgentRoute } from './[id]/duplicate/route'
import { GET as getTemplatesRoute } from './templates/route'

describe('AI Agent Builder API Routes (Plan 03-02)', () => {
  beforeEach(() => {
    h.isUnauthenticated = false
    h.isRateLimited = false
    h.currentUserRole = 'admin'
    vi.clearAllMocks()
  })

  describe('GET /api/ai/agents', () => {
    it('returns 401 when unauthenticated', async () => {
      h.isUnauthenticated = true
      const req = new Request('https://app.test/api/ai/agents')
      const res = (await getAgentsList(req)) as unknown as MockResponse
      expect(res.status).toBe(401)
    })

    it('returns 429 when rate limited', async () => {
      h.isRateLimited = true
      const req = new Request('https://app.test/api/ai/agents')
      const res = (await getAgentsList(req)) as unknown as MockResponse
      expect(res.status).toBe(429)
    })

    it('returns 200 with list of agents for viewer role', async () => {
      h.currentUserRole = 'viewer'
      const req = new Request('https://app.test/api/ai/agents?category=support&status=active')
      const res = (await getAgentsList(req)) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.agents).toHaveLength(1)
      expect(res.body.agents?.[0].name).toBe('Support Agent')
      expect(res.body.total).toBe(1)
    })
  })

  describe('POST /api/ai/agents', () => {
    it('returns 403 when user is viewer or agent', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('https://app.test/api/ai/agents', {
        method: 'POST',
        body: JSON.stringify({ name: 'New Bot', systemPrompt: 'Hi', modelId: 'gpt-4o' }),
      })
      const res = (await createAgentRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('returns 400 when body is invalid JSON or missing required fields', async () => {
      const req = new Request('https://app.test/api/ai/agents', {
        method: 'POST',
        body: JSON.stringify({ name: '', systemPrompt: '', modelId: '' }),
      })
      const res = (await createAgentRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('Agent name is required')
    })

    it('returns 201 when created successfully by admin', async () => {
      const req = new Request('https://app.test/api/ai/agents', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Sales Pro',
          description: 'Top seller',
          systemPrompt: 'You are an aggressive closer.',
          modelId: 'gpt-4o',
          temperature: 0.8,
          maxTokens: 2048,
        }),
      })
      const res = (await createAgentRoute(req)) as unknown as MockResponse
      expect(res.status).toBe(201)
      expect(res.body.agent?.name).toBe('Sales Pro')
      expect(res.body.agent?.currentVersion?.versionNumber).toBe(1)
    })
  })

  describe('GET /api/ai/agents/[id]', () => {
    it('returns 404 when agent not found', async () => {
      const req = new Request('https://app.test/api/ai/agents/non-existent')
      const res = (await getAgentDetail(req, {
        params: Promise.resolve({ id: 'non-existent' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(404)
    })

    it('returns 200 with agent details and version history', async () => {
      const req = new Request('https://app.test/api/ai/agents/ag-1')
      const res = (await getAgentDetail(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.agent?.name).toBe('Detailed Agent')
      expect(res.body.versions).toHaveLength(1)
    })
  })

  describe('PATCH /api/ai/agents/[id]', () => {
    it('returns 403 when user is viewer', async () => {
      h.currentUserRole = 'viewer'
      const req = new Request('https://app.test/api/ai/agents/ag-1', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'New Name' }),
      })
      const res = (await patchAgentRoute(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('updates metadata in-place without version increment', async () => {
      const req = new Request('https://app.test/api/ai/agents/ag-1', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Renamed Bot', description: 'Updated info' }),
      })
      const res = (await patchAgentRoute(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.agent?.name).toBe('Renamed Bot')
      expect(res.body.agent?.currentVersion?.versionNumber).toBe(1)
    })

    it('increments version to 2 when prompt or execution parameters change', async () => {
      const req = new Request('https://app.test/api/ai/agents/ag-1', {
        method: 'PATCH',
        body: JSON.stringify({
          systemPrompt: 'Brand new system prompt for v2.',
          temperature: 0.3,
        }),
      })
      const res = (await patchAgentRoute(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.agent?.currentVersion?.versionNumber).toBe(2)
      expect(res.body.agent?.currentVersionId).toBe('v-2')
    })
  })

  describe('DELETE /api/ai/agents/[id]', () => {
    it('returns 403 for non-admin role', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('https://app.test/api/ai/agents/ag-1', {
        method: 'DELETE',
      })
      const res = (await deleteAgentRoute(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(403)
    })

    it('deletes agent when requested by admin', async () => {
      const req = new Request('https://app.test/api/ai/agents/ag-1', {
        method: 'DELETE',
      })
      const res = (await deleteAgentRoute(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
    })
  })

  describe('POST /api/ai/agents/[id]/duplicate', () => {
    it('clones agent into draft with copy prefix', async () => {
      const req = new Request('https://app.test/api/ai/agents/ag-1/duplicate', {
        method: 'POST',
      })
      const res = (await duplicateAgentRoute(req, {
        params: Promise.resolve({ id: 'ag-1' }),
      })) as unknown as MockResponse
      expect(res.status).toBe(201)
      expect(res.body.agent?.name).toBe('[Copy] Detailed Agent')
      expect(res.body.agent?.status).toBe('draft')
    })
  })

  describe('GET /api/ai/agents/templates', () => {
    it('returns pre-configured templates with resolved models', async () => {
      const res = (await getTemplatesRoute()) as unknown as MockResponse
      expect(res.status).toBe(200)
      expect(res.body.templates).toBeDefined()
      expect(res.body.templates?.length).toBeGreaterThanOrEqual(5)
    })
  })
})
