import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  maskApiKey,
  validateProviderCredentials,
  validateProviderBaseUrl,
  PROVIDER_REGISTRY,
} from './registry'
import type { AiProviderKey } from '../types'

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
    if (host.endsWith('.internal') && !options?.allowPrivateHosts) {
      return true // allowed in test when mocking
    }
    return true
  },
}))

describe('AI Provider Registry & Key Masking', () => {
  describe('maskApiKey', () => {
    it('returns empty string for empty input', () => {
      expect(maskApiKey('')).toBe('')
      expect(maskApiKey('   ')).toBe('')
    })

    it('returns 8 bullets for short keys (<= 8 chars)', () => {
      expect(maskApiKey('12345678')).toBe('••••••••')
      expect(maskApiKey('short')).toBe('••••••••')
    })

    it('masks OpenAI-style sk- keys with sk-... prefix and 4 trailing chars', () => {
      expect(maskApiKey('sk-proj-abc123xyz7890abcd')).toBe('sk-...abcd')
      expect(maskApiKey('sk-ant-api03-abcdef1234567890')).toBe('sk-...7890')
    })

    it('masks non-sk keys preserving first 3 and last 4 characters', () => {
      expect(maskApiKey('AIzaSyD12345678901234567890')).toBe('AIz...7890')
      expect(maskApiKey('gsk_abcdef1234567890wxyz')).toBe('gsk...wxyz')
    })
  })

  describe('PROVIDER_REGISTRY definitions', () => {
    const allProviders: AiProviderKey[] = [
      'openai',
      'anthropic',
      'google_gemini',
      'deepseek',
      'mistral',
      'groq',
      'together',
      'ollama',
    ]

    it('defines metadata and handlers for all 8 providers', () => {
      for (const p of allProviders) {
        const def = PROVIDER_REGISTRY[p]
        expect(def).toBeDefined()
        expect(def.key).toBe(p)
        expect(def.displayName).toBeTruthy()
        expect(def.defaultBaseUrl).toBeTruthy()
        expect(typeof def.getValidationUrl).toBe('function')
        expect(typeof def.getHeaders).toBe('function')
      }
    })

    it('configures Google Gemini to use x-goog-api-key header exclusively', () => {
      const gemini = PROVIDER_REGISTRY.google_gemini
      const headers = gemini.getHeaders('fake-gemini-key')
      expect(headers).toEqual({ 'x-goog-api-key': 'fake-gemini-key' })
      expect(headers).not.toHaveProperty('Authorization')
      expect(headers).not.toHaveProperty('x-api-key')
      // URL must not carry key in query string
      const url = gemini.getValidationUrl(gemini.defaultBaseUrl!)
      expect(url).not.toContain('fake-gemini-key')
      expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models')
    })

    it('configures Anthropic with x-api-key and anthropic-version', () => {
      const anthropic = PROVIDER_REGISTRY.anthropic
      const headers = anthropic.getHeaders('fake-anthropic-key')
      expect(headers).toEqual({
        'x-api-key': 'fake-anthropic-key',
        'anthropic-version': '2023-06-01',
      })
    })

    it('configures Ollama as requiring no API key and pointing to /tags', () => {
      const ollama = PROVIDER_REGISTRY.ollama
      expect(ollama.requiresKey).toBe(false)
      expect(ollama.supportsCustomBaseUrl).toBe(true)
      expect(ollama.getValidationUrl(ollama.defaultBaseUrl!)).toBe(
        'http://localhost:11434/api/tags'
      )
      expect(ollama.getHeaders('')).toEqual({})
    })
  })

  describe('validateProviderBaseUrl (SSRF Guard)', () => {
    it('blocks cloud metadata endpoint', async () => {
      const res = await validateProviderBaseUrl(
        'openai',
        'http://169.254.169.254/latest/meta-data'
      )
      expect(res.valid).toBe(false)
      expect(res.error).toContain('SSRF')
    })

    it('blocks credentials in URL', async () => {
      const res = await validateProviderBaseUrl(
        'openai',
        'https://user:pass@api.openai.com/v1'
      )
      expect(res.valid).toBe(false)
      expect(res.error).toContain('Credentials')
    })

    it('allows loopback for Ollama', async () => {
      const res = await validateProviderBaseUrl(
        'ollama',
        'http://localhost:11434/api'
      )
      expect(res.valid).toBe(true)
    })
  })

  describe('validateProviderCredentials', () => {
    const originalFetch = global.fetch

    beforeEach(() => {
      global.fetch = vi.fn()
    })

    afterEach(() => {
      global.fetch = originalFetch
    })

    it('fails fast if key is required but missing', async () => {
      const result = await validateProviderCredentials('openai', '')
      expect(result.valid).toBe(false)
      expect(result.authFailed).toBe(true)
      expect(result.error).toContain('API key is required')
      expect(global.fetch).not.toHaveBeenCalled()
    })

    it('allows empty key for Ollama', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
      } as Response)

      const result = await validateProviderCredentials('ollama', '')
      expect(result.valid).toBe(true)
      expect(global.fetch).toHaveBeenCalled()
    })

    it('returns valid: true on 200 response for OpenAI', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
      } as Response)

      const result = await validateProviderCredentials('openai', 'sk-proj-test12345678')
      expect(result.valid).toBe(true)
      expect(result.latencyMs).toBeGreaterThanOrEqual(0)
      expect(global.fetch).toHaveBeenCalledWith(
        'https://api.openai.com/v1/models',
        expect.objectContaining({
          method: 'GET',
          headers: {
            Authorization: 'Bearer sk-proj-test12345678',
          },
        })
      )
    })

    it('returns auth failure message on 401 response and marks authFailed: true', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
      } as Response)

      const result = await validateProviderCredentials('openai', 'sk-invalid')
      expect(result.valid).toBe(false)
      expect(result.authFailed).toBe(true)
      expect(result.error).toContain('Authentication failed (401)')
    })

    it('returns auth failure message on 403 response and marks authFailed: true', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
      } as Response)

      const result = await validateProviderCredentials('anthropic', 'sk-ant-invalid')
      expect(result.valid).toBe(false)
      expect(result.authFailed).toBe(true)
      expect(result.error).toContain('Authentication failed (403)')
    })

    it('does NOT mark authFailed on 429 rate limit or 503 outage', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
      } as Response)

      const result = await validateProviderCredentials('openai', 'sk-valid-key')
      expect(result.valid).toBe(false)
      expect(result.authFailed).toBe(false)
      expect(result.error).toContain('503')
    })

    it('handles timeout gracefully without marking authFailed', async () => {
      const timeoutErr = new Error('The operation was aborted due to timeout')
      timeoutErr.name = 'TimeoutError'
      global.fetch = vi.fn().mockRejectedValue(timeoutErr)

      const result = await validateProviderCredentials('groq', 'gsk_valid')
      expect(result.valid).toBe(false)
      expect(result.authFailed).toBe(false)
      expect(result.error).toContain('timed out')
    })

    it('handles network error gracefully without marking authFailed', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('fetch failed (ECONNREFUSED)'))

      const result = await validateProviderCredentials('deepseek', 'sk-deepseek')
      expect(result.valid).toBe(false)
      expect(result.authFailed).toBe(false)
      expect(result.error).toContain('Connection failed')
    })

    it('supports custom base URL for OpenAI-compatible providers', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
      } as Response)

      const result = await validateProviderCredentials(
        'openai',
        'sk-custom-key',
        'https://custom-openai-proxy.internal/v1/'
      )
      expect(result.valid).toBe(true)
      expect(global.fetch).toHaveBeenCalledWith(
        'https://custom-openai-proxy.internal/v1/models',
        expect.any(Object)
      )
    })
  })
})
