import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createClient, resetBrowserClientForTesting } from './client'

const mockCreateBrowserClient = vi.fn()

vi.mock('@supabase/ssr', () => ({
  createBrowserClient: (url: string, key: string) => mockCreateBrowserClient(url, key),
}))

describe('Supabase Browser Client Initialization', () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const origKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const origWindow = globalThis.window

  beforeEach(() => {
    vi.clearAllMocks()
    resetBrowserClientForTesting()
    mockCreateBrowserClient.mockReturnValue({
      auth: { getUser: vi.fn() },
      from: vi.fn(),
    })
  })

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = origKey
    if (origWindow !== undefined) {
      ;(globalThis as { window?: unknown }).window = origWindow
    } else {
      delete (globalThis as { window?: unknown }).window
    }
    resetBrowserClientForTesting()
  })

  describe('Browser runtime (typeof window !== "undefined")', () => {
    beforeEach(() => {
      // Simulate browser environment
      ;(globalThis as { window?: unknown }).window = {}
    })

    it('throws actionable error when NEXT_PUBLIC_SUPABASE_URL is missing', () => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'

      expect(() => createClient()).toThrow(
        'Missing required Supabase browser configuration: NEXT_PUBLIC_SUPABASE_URL must be configured in environment.',
      )
      expect(mockCreateBrowserClient).not.toHaveBeenCalled()
    })

    it('throws actionable error when NEXT_PUBLIC_SUPABASE_ANON_KEY is missing', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://myproject.supabase.co'
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

      expect(() => createClient()).toThrow(
        'Missing required Supabase browser configuration: NEXT_PUBLIC_SUPABASE_ANON_KEY must be configured in environment.',
      )
      expect(mockCreateBrowserClient).not.toHaveBeenCalled()
    })

    it('throws actionable error listing both when both keys are missing', () => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

      expect(() => createClient()).toThrow(
        'Missing required Supabase browser configuration: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY must be configured in environment.',
      )
      expect(mockCreateBrowserClient).not.toHaveBeenCalled()
    })

    it('initializes Supabase client when valid configuration is provided', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://valid-supabase.co'
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'valid-anon-key-123'

      const client = createClient()
      expect(client).toBeDefined()
      expect(mockCreateBrowserClient).toHaveBeenCalledWith(
        'https://valid-supabase.co',
        'valid-anon-key-123',
      )

      // Verifies singleton reuse
      const client2 = createClient()
      expect(client2).toBe(client)
      expect(mockCreateBrowserClient).toHaveBeenCalledTimes(1)
    })
  })

  describe('Prerender / Server environment (typeof window === "undefined")', () => {
    beforeEach(() => {
      // Simulate server-side / prerender environment
      // @ts-expect-error remove window
      delete globalThis.window
      delete process.env.NEXT_PUBLIC_SUPABASE_URL
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    })

    it('returns a defensive prerender proxy without throwing or calling createBrowserClient with placeholders', () => {
      const client = createClient()
      expect(client).toBeDefined()
      expect(mockCreateBrowserClient).not.toHaveBeenCalled()
    })

    it('throws explicit error when calling live data operations on prerender proxy', () => {
      const client = createClient()

      expect(() => client.from('users')).toThrow(
        'Supabase client.from cannot be executed during server-side static prerendering without valid configuration.',
      )

      expect(() => client.auth.signInWithPassword({ email: 'a@b.com', password: 'pwd' })).toThrow(
        'Supabase auth.signInWithPassword cannot be executed during server-side static prerendering without valid configuration.',
      )
    })
  })
})
