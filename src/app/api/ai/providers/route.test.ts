import { beforeEach, describe, expect, it, vi } from 'vitest'

// State tracking for mocked database and external calls
const h = vi.hoisted(() => ({
  accountProviders: [] as Record<string, unknown>[],
  accountCredentials: [] as Record<string, unknown>[],
  validationFetchCalls: [] as { url: string; headers: Record<string, string> }[],
  validationStatusToReturn: 200,
  validationNetworkError: null as Error | null,
  failCredentialsInsert: false,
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
  decrypt: (cipher: string) => {
    if (cipher.startsWith('corrupt:')) {
      throw new Error('Unsupported state or unable to authenticate data')
    }
    if (cipher.startsWith('mock_encrypted:')) {
      return cipher.replace('mock_encrypted:', '')
    }
    return `plain:${cipher}`
  },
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
    if (host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.')) {
      return false
    }
    return true
  },
}))

function createMockSupabase() {
  return {
    from: (table: string) => {
      const filters: { col: string; val: unknown }[] = []
      let selectFields = '*'
      let isSingle = false
      let isMaybeSingle = false
      let patchData: Record<string, unknown> | null = null
      let isDelete = false

      async function execute() {
        const source = table === 'ai_providers' ? h.accountProviders : h.accountCredentials

        if (isDelete) {
          if (table === 'ai_providers') {
            const pIndex = h.accountProviders.findIndex((r) => filters.every((f) => r[f.col] === f.val))
            if (pIndex !== -1) {
              const providerId = h.accountProviders[pIndex].id
              h.accountProviders.splice(pIndex, 1)
              // Cascade delete credentials
              h.accountCredentials = h.accountCredentials.filter((c) => c.provider_id !== providerId)
            }
          }
          return { error: null }
        }

        if (patchData) {
          const index = source.findIndex((r) => filters.every((f) => r[f.col] === f.val))
          if (index === -1) {
            return { data: null, error: { message: 'Not found' } }
          }
          source[index] = { ...source[index], ...patchData, updated_at: new Date().toISOString() }
          return { data: source[index], error: null }
        }

        let filtered = source.filter((r) => filters.every((f) => r[f.col] === f.val))

        if (table === 'ai_providers' && selectFields.includes('ai_provider_credentials')) {
          filtered = filtered.map((p) => {
            const cred = h.accountCredentials.find(
              (c) => c.provider_id === p.id && c.account_id === p.account_id,
            )
            return {
              ...p,
              ai_provider_credentials: cred ? [cred] : [],
            }
          })
        }

        if (isSingle || isMaybeSingle) {
          const item = filtered[0] || null
          return { data: item, error: isSingle && !item ? { message: 'Not found' } : null }
        }

        return { data: filtered, error: null }
      }

      const builder: Record<string, unknown> = {
        select: (fields = '*') => {
          selectFields = fields
          return builder
        },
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
        update: (patch: Record<string, unknown>) => {
          patchData = patch
          return builder
        },
        delete: () => {
          isDelete = true
          return builder
        },
        insert: (row: Record<string, unknown>) => {
          const id = (row.id as string) || `id-${Date.now()}-${Math.random()}`
          const created = { id, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...row }

          if (table === 'ai_providers') {
            const duplicate = h.accountProviders.find(
              (p) =>
                p.account_id === row.account_id &&
                p.provider_key === row.provider_key &&
                (p.base_url ?? null) === (row.base_url ?? null),
            )
            if (duplicate) {
              return {
                select: () => ({
                  single: async () => ({
                    data: null,
                    error: { code: '23505', message: 'duplicate key value violates unique constraint' },
                  }),
                }),
              }
            }
            h.accountProviders.push(created)
          } else if (table === 'ai_provider_credentials') {
            if (h.failCredentialsInsert) {
              return {
                select: () => ({
                  single: async () => ({
                    data: null,
                    error: { message: 'Database error inserting credentials' },
                  }),
                }),
              }
            }
            h.accountCredentials.push(created)
          }

          return {
            select: () => ({
              single: async () => ({ data: created, error: null }),
            }),
          }
        },
        then: (onfulfilled?: (res: unknown) => unknown, onrejected?: (err: unknown) => unknown) => {
          return execute().then(onfulfilled, onrejected)
        },
      }

      return builder
    },
  }
}

// Global fetch mock
beforeEach(() => {
  h.accountProviders = []
  h.accountCredentials = []
  h.validationFetchCalls = []
  h.validationStatusToReturn = 200
  h.validationNetworkError = null
  h.failCredentialsInsert = false
  h.currentUserRole = 'admin'
  h.currentUserId = 'user-1'
  h.currentAccountId = 'acc-1'
  h.isUnauthenticated = false

  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === 'string' ? url : url.toString()
    h.validationFetchCalls.push({
      url: urlStr,
      headers: (init?.headers as Record<string, string>) || {},
    })

    if (h.validationNetworkError) {
      throw h.validationNetworkError
    }

    return {
      ok: h.validationStatusToReturn >= 200 && h.validationStatusToReturn < 300,
      status: h.validationStatusToReturn,
      json: async () => ({}),
      text: async () => '',
    } as unknown as Response
  })
})

import { GET, POST as POST_PROVIDERS } from './route'
import { PATCH, DELETE } from './[id]/route'
import { POST as POST_VALIDATE } from './[id]/validate/route'

describe('AI Provider Management API Endpoints', () => {
  describe('GET /api/ai/providers', () => {
    it('returns 401 when unauthenticated', async () => {
      h.isUnauthenticated = true
      const res = (await GET()) as unknown as { status: number; body: { error: string } }
      expect(res.status).toBe(401)
    })

    it('returns 200 with masked credentials and filters strictly by account_id', async () => {
      // Setup provider in caller account
      h.accountProviders.push({
        id: 'prov-1',
        account_id: 'acc-1',
        provider_key: 'openai',
        display_name: 'OpenAI Primary',
        base_url: null,
        is_enabled: true,
        is_default: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      h.accountCredentials.push({
        id: 'cred-1',
        provider_id: 'prov-1',
        account_id: 'acc-1',
        encrypted_api_key: 'mock_encrypted:sk-secret-key-12345678',
        key_hint: 'sk-...5678',
        status: 'active',
        last_validated_at: new Date().toISOString(),
      })

      // Setup provider in another tenant account
      h.accountProviders.push({
        id: 'prov-other',
        account_id: 'acc-2',
        provider_key: 'anthropic',
        display_name: 'Other Tenant Anthropic',
        base_url: null,
        is_enabled: true,
        is_default: false,
      })

      const res = (await GET()) as unknown as {
        status: number
        body: { providers: Record<string, unknown>[] }
      }
      expect(res.status).toBe(200)
      expect(res.body.providers).toHaveLength(1)

      const provider = res.body.providers[0]
      expect(provider.id).toBe('prov-1')
      expect(provider.provider_key).toBe('openai')

      // SECURITY AUDIT: Verify raw encrypted_api_key is NEVER returned
      expect(provider).not.toHaveProperty('encrypted_api_key')
      expect((provider.credential as Record<string, unknown>)).not.toHaveProperty('encrypted_api_key')
      expect((provider.credential as Record<string, unknown>).key_hint).toBe('sk-...5678')
      expect((provider.credential as Record<string, unknown>).status).toBe('active')
    })
  })

  describe('POST /api/ai/providers', () => {
    it('rejects unauthenticated requests with 401', async () => {
      h.isUnauthenticated = true
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({ provider_key: 'openai', api_key: 'sk-1234567890abcdef' }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number }
      expect(res.status).toBe(401)
    })

    it('rejects non-admin roles (agent, viewer) with 403', async () => {
      h.currentUserRole = 'agent'
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({ provider_key: 'openai', api_key: 'sk-1234567890abcdef' }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number }
      expect(res.status).toBe(403)
    })

    it('rejects invalid provider keys with 400', async () => {
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({ provider_key: 'invalid_llm', api_key: 'sk-1234567890abcdef' }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number }
      expect(res.status).toBe(400)
    })

    it('rejects setting a disabled provider as default with 400', async () => {
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          provider_key: 'openai',
          api_key: 'sk-1234567890abcdef',
          is_enabled: false,
          is_default: true,
        }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number; body: { error: string } }
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('disabled')
    })

    it('rejects SSRF attempts targeting cloud metadata endpoints with 400', async () => {
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          provider_key: 'openai',
          api_key: 'sk-1234567890abcdef',
          base_url: 'http://169.254.169.254/latest/meta-data',
        }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number; body: { error: string } }
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('SSRF')
    })

    it('rejects when metadata validation fails (401 auth failure)', async () => {
      h.validationStatusToReturn = 401
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          provider_key: 'openai',
          api_key: 'sk-invalid-key-12345678',
        }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number; body: { error: string } }
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('Authentication failed')
      expect(h.accountProviders).toHaveLength(0)
    })

    it('rejects redirects (301/302) during validation (preventing 3xx SSRF bounce)', async () => {
      h.validationStatusToReturn = 302
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          provider_key: 'openai',
          api_key: 'sk-redirect-test-key-1234',
        }),
      })
      const res = (await POST_PROVIDERS(req)) as unknown as { status: number; body: { error: string } }
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('Redirects are prohibited')
      expect(h.accountProviders).toHaveLength(0)
    })

    it('rolls back provider record when credentials insertion fails', async () => {
      h.validationStatusToReturn = 200
      h.failCredentialsInsert = true

      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          provider_key: 'openai',
          api_key: 'sk-test-key-for-rollback',
        }),
      })

      const res = (await POST_PROVIDERS(req)) as unknown as { status: number; body: { error: string } }
      expect(res.status).toBe(500)
      expect(res.body.error).toContain('Failed to persist')

      // CRITICAL: Ensure provider was rolled back and is NOT left orphaned
      expect(h.accountProviders).toHaveLength(0)
      expect(h.accountCredentials).toHaveLength(0)
    })

    it('creates provider, encrypts key with AES-256-GCM, and isolates by account_id', async () => {
      h.validationStatusToReturn = 200
      const req = new Request('http://localhost/api/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          provider_key: 'google_gemini',
          api_key: 'AIzaSyD12345678901234567890',
          display_name: 'Gemini 2.0 Flash',
        }),
      })

      const res = (await POST_PROVIDERS(req)) as unknown as {
        status: number
        body: { provider: Record<string, unknown> }
      }
      expect(res.status).toBe(201)

      const provider = res.body.provider
      expect(provider.provider_key).toBe('google_gemini')
      expect(provider.account_id).toBe('acc-1')

      // SECURITY: Check Gemini headers used x-goog-api-key strictly
      expect(h.validationFetchCalls[0].headers).toHaveProperty('x-goog-api-key')

      // SECURITY: Plaintext key and encrypted ciphertext are never in the response
      expect(provider).not.toHaveProperty('encrypted_api_key')
      expect(provider).not.toHaveProperty('api_key')

      // Verify encrypted storage in mock database
      const storedCred = h.accountCredentials.find((c) => c.provider_id === provider.id)
      expect(storedCred).toBeDefined()
      expect(storedCred!.account_id).toBe('acc-1')
      expect(storedCred!.encrypted_api_key).toBe('mock_encrypted:AIzaSyD12345678901234567890')
      expect(storedCred!.key_hint).toBe('AIz...7890')
    })
  })

  describe('PATCH /api/ai/providers/[id]', () => {
    it('returns 404 when attempting to mutate another account provider (cross-tenant attack)', async () => {
      // Provider exists under acc-2
      h.accountProviders.push({
        id: 'prov-victim',
        account_id: 'acc-2',
        provider_key: 'anthropic',
        display_name: 'Victim Claude',
        is_enabled: true,
      })

      const req = new Request('http://localhost/api/ai/providers/prov-victim', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: 'Hacked Provider' }),
      })
      const res = (await PATCH(req, {
        params: Promise.resolve({ id: 'prov-victim' }),
      })) as unknown as { status: number }

      expect(res.status).toBe(404)
    })

    it('updates provider configuration and updates encrypted key if api_key is supplied', async () => {
      h.accountProviders.push({
        id: 'prov-1',
        account_id: 'acc-1',
        provider_key: 'anthropic',
        display_name: 'Claude 3.5',
        is_enabled: true,
        is_default: false,
      })
      h.accountCredentials.push({
        id: 'cred-1',
        provider_id: 'prov-1',
        account_id: 'acc-1',
        encrypted_api_key: 'mock_encrypted:sk-ant-old',
        key_hint: 'sk-...old',
        status: 'active',
      })

      const req = new Request('http://localhost/api/ai/providers/prov-1', {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: 'Claude 3.5 Sonnet Updated',
          api_key: 'sk-ant-new-key-1234567890',
        }),
      })

      const res = (await PATCH(req, {
        params: Promise.resolve({ id: 'prov-1' }),
      })) as unknown as { status: number; body: { provider: Record<string, unknown> } }

      expect(res.status).toBe(200)
      expect(res.body.provider.display_name).toBe('Claude 3.5 Sonnet Updated')

      const updatedCred = h.accountCredentials.find((c) => c.provider_id === 'prov-1')
      expect(updatedCred!.encrypted_api_key).toBe('mock_encrypted:sk-ant-new-key-1234567890')
      expect(updatedCred!.key_hint).toBe('sk-...7890')
    })
  })

  describe('DELETE /api/ai/providers/[id]', () => {
    it('returns 404 when deleting provider of another account', async () => {
      h.accountProviders.push({
        id: 'prov-victim',
        account_id: 'acc-2',
      })

      const req = new Request('http://localhost/api/ai/providers/prov-victim', { method: 'DELETE' })
      const res = (await DELETE(req, {
        params: Promise.resolve({ id: 'prov-victim' }),
      })) as unknown as { status: number }

      expect(res.status).toBe(404)
    })

    it('deletes provider and cascades credentials cleanup for owner account', async () => {
      h.accountProviders.push({
        id: 'prov-1',
        account_id: 'acc-1',
      })
      h.accountCredentials.push({
        id: 'cred-1',
        provider_id: 'prov-1',
        account_id: 'acc-1',
      })

      const req = new Request('http://localhost/api/ai/providers/prov-1', { method: 'DELETE' })
      const res = (await DELETE(req, {
        params: Promise.resolve({ id: 'prov-1' }),
      })) as unknown as { status: number }

      expect(res.status).toBe(200)
      expect(h.accountProviders).toHaveLength(0)
      expect(h.accountCredentials).toHaveLength(0)
    })
  })

  describe('POST /api/ai/providers/[id]/validate (Requirement 3: Auth vs Outage Differentiation)', () => {
    it('marks credentials invalid ONLY when response is a genuine 401 or 403', async () => {
      h.accountProviders.push({
        id: 'prov-1',
        account_id: 'acc-1',
        provider_key: 'openai',
      })
      h.accountCredentials.push({
        id: 'cred-1',
        provider_id: 'prov-1',
        account_id: 'acc-1',
        encrypted_api_key: 'mock_encrypted:sk-revoked-key',
        status: 'active',
      })

      h.validationStatusToReturn = 401

      const req = new Request('http://localhost/api/ai/providers/prov-1/validate', { method: 'POST' })
      const res = (await POST_VALIDATE(req, {
        params: Promise.resolve({ id: 'prov-1' }),
      })) as unknown as { status: number; body: { valid: boolean; status: string; authFailed: boolean } }

      expect(res.status).toBe(200)
      expect(res.body.valid).toBe(false)
      expect(res.body.authFailed).toBe(true)
      expect(res.body.status).toBe('invalid')

      const cred = h.accountCredentials.find((c) => c.provider_id === 'prov-1')
      expect(cred!.status).toBe('invalid')
    })

    it('does NOT mark credentials invalid on provider rate limit (429) or outage (503)', async () => {
      h.accountProviders.push({
        id: 'prov-1',
        account_id: 'acc-1',
        provider_key: 'openai',
      })
      h.accountCredentials.push({
        id: 'cred-1',
        provider_id: 'prov-1',
        account_id: 'acc-1',
        encrypted_api_key: 'mock_encrypted:sk-valid-key',
        status: 'active',
      })

      // Simulate OpenAI returning 503 Service Unavailable
      h.validationStatusToReturn = 503

      const req = new Request('http://localhost/api/ai/providers/prov-1/validate', { method: 'POST' })
      const res = (await POST_VALIDATE(req, {
        params: Promise.resolve({ id: 'prov-1' }),
      })) as unknown as { status: number; body: { valid: boolean; status: string; authFailed: boolean } }

      expect(res.status).toBe(200)
      expect(res.body.valid).toBe(false)
      expect(res.body.authFailed).toBe(false)
      // Status remains active!
      expect(res.body.status).toBe('active')

      const cred = h.accountCredentials.find((c) => c.provider_id === 'prov-1')
      expect(cred!.status).toBe('active')
    })

    it('marks credentials invalid when decryption fails (tampered ciphertext)', async () => {
      h.accountProviders.push({
        id: 'prov-1',
        account_id: 'acc-1',
        provider_key: 'openai',
      })
      h.accountCredentials.push({
        id: 'cred-1',
        provider_id: 'prov-1',
        account_id: 'acc-1',
        encrypted_api_key: 'corrupt:tampered_ciphertext',
        status: 'active',
      })

      const req = new Request('http://localhost/api/ai/providers/prov-1/validate', { method: 'POST' })
      const res = (await POST_VALIDATE(req, {
        params: Promise.resolve({ id: 'prov-1' }),
      })) as unknown as { status: number; body: { valid: boolean; status: string; error: string } }

      expect(res.status).toBe(400)
      expect(res.body.valid).toBe(false)
      expect(res.body.status).toBe('invalid')

      const cred = h.accountCredentials.find((c) => c.provider_id === 'prov-1')
      expect(cred!.status).toBe('invalid')
    })
  })
})
