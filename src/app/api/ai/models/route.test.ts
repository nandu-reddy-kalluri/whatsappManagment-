import { beforeEach, describe, expect, it, vi } from 'vitest'

// State tracking for mocked database and external calls
const h = vi.hoisted(() => ({
  catalogModels: [] as Record<string, unknown>[],
  currentModelPricing: [] as Record<string, unknown>[],
  modelPricingHistory: [] as Record<string, unknown>[],
  accountProviders: [] as Record<string, unknown>[],
  accountCredentials: [] as Record<string, unknown>[],
  currentUserRole: 'admin' as 'admin' | 'owner' | 'agent' | 'viewer',
  currentUserId: 'user-1',
  currentAccountId: 'acc-1',
  isUnauthenticated: false,
}))

// Mock Next.js NextResponse
vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

// Mock auth context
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
      throw new (await import('@/lib/auth/account')).UnauthorizedError()
    }
    return {
      accountId: h.currentAccountId,
      userId: h.currentUserId,
      role: h.currentUserRole,
      supabase: createMockSupabase(),
    }
  },
  requireRole: async (minRole: string) => {
    if (h.isUnauthenticated) {
      throw new (await import('@/lib/auth/account')).UnauthorizedError()
    }
    const roles = ['viewer', 'agent', 'admin', 'owner']
    const userRoleIndex = roles.indexOf(h.currentUserRole)
    const minRoleIndex = roles.indexOf(minRole)
    if (userRoleIndex < minRoleIndex) {
      throw new (await import('@/lib/auth/account')).ForbiddenError()
    }
    return {
      accountId: h.currentAccountId,
      userId: h.currentUserId,
      role: h.currentUserRole,
      supabase: createMockSupabase(),
    }
  },
  toErrorResponse: (err: unknown) => {
    const status = (err as { status?: number })?.status || 500
    const message = (err as { message?: string })?.message || 'Internal Server Error'
    return {
      body: { error: message },
      status,
    }
  },
}))

// Mock WhatsApp encryption
vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: (val: string) => `mock_encrypted:${val}`,
  decrypt: (cipher: string) => cipher.replace('mock_encrypted:', ''),
}))

// Mock SSRF validator
vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: async (url: string, options?: { allowPrivateHosts?: Iterable<string> }) => {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (host === '169.254.169.254' || host === 'metadata.google.internal') {
      return false
    }
    if (options?.allowPrivateHosts) {
      const allowed = new Set(Array.from(options.allowPrivateHosts).map((x) => x.toLowerCase()))
      if (allowed.has(host)) return true
    }
    if (host === 'localhost' || host === '127.0.0.1') {
      return true
    }
    return true
  },
}))

function createMockSupabase() {
  return {
    from: (table: string) => {
      const filters: { col: string; val: unknown }[] = []
      let isSingle = false
      let isMaybeSingle = false

      async function execute() {
        let source: Record<string, unknown>[] = []
        if (table === 'model_catalog') source = h.catalogModels
        else if (table === 'current_model_pricing') source = h.currentModelPricing
        else if (table === 'model_pricing') source = h.modelPricingHistory
        else if (table === 'ai_providers') source = h.accountProviders
        else if (table === 'ai_provider_credentials') source = h.accountCredentials

        const filtered = source.filter((r) => filters.every((f) => r[f.col] === f.val))

        if (isSingle || isMaybeSingle) {
          const item = filtered[0] || null
          return { data: item, error: isSingle && !item ? { message: 'Not found' } : null }
        }

        return { data: filtered, error: null }
      }

      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push({ col, val })
          return builder
        },
        order: () => builder,
        single: () => {
          isSingle = true
          return builder
        },
        maybeSingle: () => {
          isMaybeSingle = true
          return builder
        },
        then: (onfulfilled?: (res: unknown) => unknown, onrejected?: (err: unknown) => unknown) => {
          return execute().then(onfulfilled, onrejected)
        },
      }

      return builder
    },
  }
}

beforeEach(() => {
  h.catalogModels = [
    {
      id: 'gpt-4o',
      provider_key: 'openai',
      model_name: 'GPT-4o',
      category: 'general_chat',
      context_window: 128000,
      max_output_tokens: 16384,
      supports_tools: true,
      supports_vision: true,
      supports_streaming: true,
      supports_structured_output: true,
    },
    {
      id: 'gemini-2.0-flash',
      provider_key: 'google_gemini',
      model_name: 'Gemini 2.0 Flash',
      category: 'fast_lightweight',
      context_window: 1048576,
      max_output_tokens: 8192,
      supports_tools: true,
      supports_vision: true,
      supports_streaming: true,
      supports_structured_output: true,
    },
    {
      id: 'llama3.2',
      provider_key: 'ollama',
      model_name: 'Llama 3.2 (Local)',
      category: 'general_chat',
      context_window: 128000,
      max_output_tokens: 4096,
      supports_tools: true,
      supports_vision: false,
      supports_streaming: true,
      supports_structured_output: false,
    },
  ]

  h.currentModelPricing = [
    {
      model_id: 'gpt-4o',
      input_price_per_million: 2.5,
      output_price_per_million: 10.0,
      cached_input_price_per_million: 1.25,
      currency: 'USD',
      source_url: 'https://openai.com/api/pricing/',
      verified_at: new Date().toISOString(),
      is_verified: true,
      pricing_tier: 'standard',
      verification_status: 'current',
    },
    {
      model_id: 'gemini-2.0-flash',
      input_price_per_million: 0.1,
      output_price_per_million: 0.4,
      cached_input_price_per_million: 0.025,
      currency: 'USD',
      source_url: 'https://ai.google.dev/pricing',
      verified_at: new Date().toISOString(),
      is_verified: true,
      pricing_tier: 'standard',
      verification_status: 'current',
    },
    {
      model_id: 'llama3.2',
      input_price_per_million: 0.0,
      output_price_per_million: 0.0,
      cached_input_price_per_million: 0.0,
      currency: 'USD',
      source_url: 'https://ollama.com',
      verified_at: new Date().toISOString(),
      is_verified: true,
      pricing_tier: 'local_inference',
      verification_status: 'current',
    },
  ]

  h.modelPricingHistory = [...h.currentModelPricing]

  h.accountProviders = [
    {
      id: 'prov-openai',
      account_id: 'acc-1',
      provider_key: 'openai',
      display_name: 'OpenAI Primary',
      base_url: null,
      is_enabled: true,
    },
  ]

  h.accountCredentials = [
    {
      id: 'cred-openai',
      provider_id: 'prov-openai',
      account_id: 'acc-1',
      encrypted_api_key: 'mock_encrypted:sk-test-openai-key-1234',
      status: 'active',
    },
  ]

  h.currentUserRole = 'admin'
  h.currentUserId = 'user-1'
  h.currentAccountId = 'acc-1'
  h.isUnauthenticated = false
})

import { GET as GET_MODELS } from './route'
import { GET as GET_MODEL_BY_ID } from './[id]/route'
import { POST as POST_DISCOVER } from './discover/route'

describe('AI Model Catalog API Endpoints', () => {
  describe('GET /api/ai/models', () => {
    it('returns 401 when unauthenticated', async () => {
      h.isUnauthenticated = true
      const req = new Request('http://localhost/api/ai/models')
      const res = (await GET_MODELS(req)) as unknown as { status: number }
      expect(res.status).toBe(401)
    })

    it('returns 200 with all catalog models and correctly marks isConnected', async () => {
      const req = new Request('http://localhost/api/ai/models')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string; isConnected: boolean; pricing: { inputPricePerMillion: number } }[]; total: number }
      }

      expect(res.status).toBe(200)
      expect(res.body.total).toBe(3)

      const gpt4o = res.body.models.find((m) => m.id === 'gpt-4o')
      expect(gpt4o?.isConnected).toBe(true) // OpenAI is in caller's account
      expect(gpt4o?.pricing.inputPricePerMillion).toBe(2.5)

      const gemini = res.body.models.find((m) => m.id === 'gemini-2.0-flash')
      expect(gemini?.isConnected).toBe(false) // Google Gemini is not connected
    })

    it('filters models by search string', async () => {
      const req = new Request('http://localhost/api/ai/models?search=flash')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string }[]; total: number }
      }

      expect(res.status).toBe(200)
      expect(res.body.total).toBe(1)
      expect(res.body.models[0].id).toBe('gemini-2.0-flash')
    })

    it('filters models by provider', async () => {
      const req = new Request('http://localhost/api/ai/models?provider=ollama')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string }[]; total: number }
      }

      expect(res.status).toBe(200)
      expect(res.body.total).toBe(1)
      expect(res.body.models[0].id).toBe('llama3.2')
    })

    it('filters models by category', async () => {
      const req = new Request('http://localhost/api/ai/models?category=fast_lightweight')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string }[]; total: number }
      }

      expect(res.status).toBe(200)
      expect(res.body.total).toBe(1)
      expect(res.body.models[0].id).toBe('gemini-2.0-flash')
    })

    it('filters models by onlyConnected: true', async () => {
      const req = new Request('http://localhost/api/ai/models?onlyConnected=true')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string }[]; total: number }
      }

      expect(res.status).toBe(200)
      expect(res.body.total).toBe(1)
      expect(res.body.models[0].id).toBe('gpt-4o')
    })

    it('sorts models by context_desc', async () => {
      const req = new Request('http://localhost/api/ai/models?sort=context_desc')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string; contextWindow: number }[] }
      }

      expect(res.status).toBe(200)
      expect(res.body.models[0].id).toBe('gemini-2.0-flash') // 1M tokens
      expect(res.body.models[0].contextWindow).toBe(1048576)
    })

    it('sorts models by price_asc', async () => {
      const req = new Request('http://localhost/api/ai/models?sort=price_asc')
      const res = (await GET_MODELS(req)) as unknown as {
        status: number
        body: { models: { id: string }[] }
      }

      expect(res.status).toBe(200)
      expect(res.body.models[0].id).toBe('llama3.2') // $0.00
      expect(res.body.models[1].id).toBe('gemini-2.0-flash') // $0.10
      expect(res.body.models[2].id).toBe('gpt-4o') // $2.50
    })
  })

  describe('GET /api/ai/models/[id]', () => {
    it('returns 404 for unknown model ID', async () => {
      const req = new Request('http://localhost/api/ai/models/nonexistent-model')
      const res = (await GET_MODEL_BY_ID(req, {
        params: Promise.resolve({ id: 'nonexistent-model' }),
      })) as unknown as { status: number }

      expect(res.status).toBe(404)
    })

    it('returns 200 with model details and pricing history', async () => {
      const req = new Request('http://localhost/api/ai/models/gpt-4o')
      const res = (await GET_MODEL_BY_ID(req, {
        params: Promise.resolve({ id: 'gpt-4o' }),
      })) as unknown as {
        status: number
        body: { model: { id: string; isConnected: boolean }; pricingHistory: { sourceUrl: string }[] }
      }

      expect(res.status).toBe(200)
      expect(res.body.model.id).toBe('gpt-4o')
      expect(res.body.model.isConnected).toBe(true)
      expect(res.body.pricingHistory).toHaveLength(1)
      expect(res.body.pricingHistory[0].sourceUrl).toBe('https://openai.com/api/pricing/')
    })
  })

  describe('POST /api/ai/models/discover', () => {
    it('rejects unauthenticated requests with 401', async () => {
      h.isUnauthenticated = true
      const req = new Request('http://localhost/api/ai/models/discover', { method: 'POST' })
      const res = (await POST_DISCOVER(req)) as unknown as { status: number }
      expect(res.status).toBe(401)
    })

    it('rejects non-admin roles (viewer, agent) with 403', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('http://localhost/api/ai/models/discover', { method: 'POST' })
      const res = (await POST_DISCOVER(req)) as unknown as { status: number }
      expect(res.status).toBe(403)
    })

    it('discovers live models from connected provider and matches with catalog', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'gpt-4o' }, { id: 'ft:gpt-4o:my-custom-org:v1' }],
        }),
      } as Response)

      const req = new Request('http://localhost/api/ai/models/discover', {
        method: 'POST',
        body: JSON.stringify({ provider_id: 'prov-openai' }),
      })

      const res = (await POST_DISCOVER(req)) as unknown as {
        status: number
        body: { discovered: { id: string; isCatalogMatch: boolean }[]; count: number }
      }

      expect(res.status).toBe(200)
      expect(res.body.count).toBe(2)

      const gpt4o = res.body.discovered.find((m) => m.id === 'gpt-4o')
      expect(gpt4o?.isCatalogMatch).toBe(true)

      const customModel = res.body.discovered.find((m) => m.id === 'ft:gpt-4o:my-custom-org:v1')
      expect(customModel?.isCatalogMatch).toBe(false)
    })
  })
})
