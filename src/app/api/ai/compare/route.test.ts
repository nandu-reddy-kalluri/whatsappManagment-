import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ComparisonResult } from '@/lib/ai/comparison'

interface MockResponse {
  body: {
    comparison?: ComparisonResult
    error?: string
  }
  status: number
}

const h = vi.hoisted(() => ({
  isUnauthenticated: false,
  isRateLimited: false,
  currentAccountId: 'acc-1',
  currentUserId: 'user-1',
  comparisonResult: null as unknown as ComparisonResult | null,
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
  getCurrentAccount: async () => {
    if (h.isUnauthenticated) {
      const { UnauthorizedError } = await import('@/lib/auth/account')
      throw new UnauthorizedError()
    }
    return {
      accountId: h.currentAccountId,
      userId: h.currentUserId,
      role: 'viewer',
      supabase: {} as unknown as SupabaseClient,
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

vi.mock('@/lib/ai/comparison', () => ({
  runModelComparison: vi.fn(async (_sb, _acc, prompt, modelA, modelB) => {
    if (h.comparisonResult) return h.comparisonResult

    if (!modelB) {
      return {
        mode: 'single',
        modelA: {
          modelId: modelA,
          providerKey: 'openai',
          modelName: 'GPT-4o',
          text: `Echo: ${prompt}`,
          latencyMs: 320,
          usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 },
          estimatedCostUsd: 0.0003,
          costEstimate: null,
        },
      }
    }

    return {
      mode: 'comparison',
      modelA: {
        modelId: modelA,
        providerKey: 'openai',
        modelName: 'GPT-4o',
        text: `Echo A: ${prompt}`,
        latencyMs: 300,
        usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 },
        estimatedCostUsd: 0.0003,
        costEstimate: null,
      },
      modelB: {
        modelId: modelB,
        providerKey: 'anthropic',
        modelName: 'Claude 3.5 Sonnet',
        text: `Echo B: ${prompt}`,
        latencyMs: 500,
        usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 },
        estimatedCostUsd: 0.00045,
        costEstimate: null,
      },
      deltas: {
        fasterModel: 'A',
        latencyDeltaMs: 200,
        latencyPercent: 40,
        cheaperModel: 'A',
        costDeltaUsd: 0.00015,
        costPercent: 33,
      },
    }
  }),
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({} as unknown as SupabaseClient),
}))

vi.mock('@/lib/ai/usage', () => ({
  logAiUsage: vi.fn(),
}))

import { POST } from './route'
import { runModelComparison } from '@/lib/ai/comparison'
import { logAiUsage } from '@/lib/ai/usage'

describe('POST /api/ai/compare', () => {
  beforeEach(() => {
    h.isUnauthenticated = false
    h.isRateLimited = false
    h.comparisonResult = null
    vi.clearAllMocks()
  })

  it('returns 401 when unauthenticated', async () => {
    h.isUnauthenticated = true
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'Hello', modelA: 'gpt-4o' }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(401)
  })

  it('returns 429 when rate limited', async () => {
    h.isRateLimited = true
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'Hello', modelA: 'gpt-4o' }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(429)
  })

  it('returns 400 when body is invalid JSON', async () => {
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: 'invalid-json',
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('JSON')
  })

  it('returns 400 when prompt is empty or missing', async () => {
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({ prompt: '   ', modelA: 'gpt-4o' }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('Prompt is required')
  })

  it('returns 400 when prompt exceeds 8000 characters', async () => {
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'a'.repeat(8001), modelA: 'gpt-4o' }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('Prompt is required')
  })

  it('returns 400 when modelA is missing', async () => {
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'Tell me a story' }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('modelA is required')
  })

  it('returns 200 with single model execution and logs token usage', async () => {
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'Tell me a story',
        modelA: 'gpt-4o',
        parameters: { temperature: 0.8, maxTokens: 512 },
      }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(200)
    expect(res.body.comparison).toBeDefined()
    expect(res.body.comparison?.mode).toBe('single')
    expect(res.body.comparison?.modelA.modelId).toBe('gpt-4o')
    expect(runModelComparison).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      'Tell me a story',
      'gpt-4o',
      undefined,
      { temperature: 0.8, maxTokens: 512 },
    )
    expect(logAiUsage).toHaveBeenCalledTimes(1)
    expect(logAiUsage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        accountId: 'acc-1',
        mode: 'playground',
        model: 'gpt-4o',
      }),
    )
  })

  it('returns 200 with side-by-side comparison and deltas', async () => {
    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'Compare React vs Vue',
        modelA: 'gpt-4o',
        modelB: 'claude-3-5-sonnet',
      }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(200)
    expect(res.body.comparison).toBeDefined()
    expect(res.body.comparison?.mode).toBe('comparison')
    expect(res.body.comparison?.modelA.modelId).toBe('gpt-4o')
    expect(res.body.comparison?.modelB?.modelId).toBe('claude-3-5-sonnet')
    expect(res.body.comparison?.deltas).toBeDefined()
    expect(res.body.comparison?.deltas?.fasterModel).toBe('A')
    expect(logAiUsage).toHaveBeenCalledTimes(2)
  })

  it('isolates partial model failures and returns 200', async () => {
    h.comparisonResult = {
      mode: 'comparison',
      modelA: {
        modelId: 'gpt-4o',
        providerKey: 'openai',
        modelName: 'GPT-4o',
        text: 'Successful response from A',
        latencyMs: 300,
        usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
        estimatedCostUsd: 0.0001,
        costEstimate: null,
      },
      modelB: {
        modelId: 'broken-model',
        providerKey: 'mistral',
        modelName: 'broken-model',
        text: '',
        latencyMs: 80,
        usage: null,
        estimatedCostUsd: null,
        costEstimate: null,
        error: {
          code: 'invalid_key',
          message: 'Invalid key for Mistral',
          status: 401,
        },
      },
      deltas: undefined,
    }

    const req = new Request('https://app.test/api/ai/compare', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'Test partial failure',
        modelA: 'gpt-4o',
        modelB: 'broken-model',
      }),
    })
    const res = (await POST(req)) as unknown as MockResponse
    expect(res.status).toBe(200)
    expect(res.body.comparison?.modelA.text).toBe('Successful response from A')
    expect(res.body.comparison?.modelB?.error?.code).toBe('invalid_key')
    expect(res.body.comparison?.deltas).toBeUndefined()
  })
})
