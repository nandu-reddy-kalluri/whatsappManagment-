import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  executeModelPrompt,
  runModelComparison,
  inferProviderFromModelId,
} from './comparison'
import type { SupabaseClient } from '@supabase/supabase-js'
import { encrypt } from '@/lib/whatsapp/encryption'

describe('Model Comparison Engine (Plan 02-03)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function createMockSupabase(overrides?: {
    isProviderEnabled?: boolean
    hasCredentials?: boolean
    pricing?: { input: number; output: number }
  }) {
    const isEnabled = overrides?.isProviderEnabled !== false
    const hasCreds = overrides?.hasCredentials !== false
    const pricing = overrides?.pricing ?? { input: 2.5, output: 10.0 }
    const validEncryptedKey = encrypt('test-secret-key-123')

    return {
      from: vi.fn((table: string) => {
        if (table === 'model_catalog') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockImplementation((_col: string, val: string) => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: val,
                  provider_key: val.startsWith('claude') ? 'anthropic' : 'openai',
                  model_name: val,
                  category: 'general_chat',
                  context_window: 128000,
                  max_output_tokens: 4096,
                  supports_tools: true,
                  supports_vision: true,
                  supports_streaming: true,
                  supports_structured_output: true,
                },
                error: null,
              }),
            })),
          }
        }
        if (table === 'current_model_pricing') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockImplementation((_col: string, val: string) => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: `price-${val}`,
                  model_id: val,
                  input_price_per_million: pricing.input,
                  output_price_per_million: pricing.output,
                  cached_input_price_per_million: 1.25,
                  currency: 'USD',
                  effective_date: new Date().toISOString(),
                  source_url: 'https://openai.com/api/pricing/',
                  verified_at: new Date().toISOString(),
                  is_verified: true,
                  pricing_tier: 'standard',
                  verification_status: 'current',
                },
                error: null,
              }),
            })),
          }
        }
        if (table === 'ai_providers') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: 'prov-mock',
                base_url: null,
                is_enabled: isEnabled,
              },
              error: null,
            }),
          }
        }
        if (table === 'ai_provider_credentials') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: hasCreds ? { encrypted_api_key: validEncryptedKey } : null,
              error: null,
            }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }),
    } as unknown as SupabaseClient
  }

  describe('inferProviderFromModelId', () => {
    it('infers correct provider keys from naming conventions', () => {
      expect(inferProviderFromModelId('gpt-4o')).toBe('openai')
      expect(inferProviderFromModelId('o1-mini')).toBe('openai')
      expect(inferProviderFromModelId('claude-3-5-sonnet-20241022')).toBe('anthropic')
      expect(inferProviderFromModelId('gemini-2.0-flash')).toBe('google_gemini')
      expect(inferProviderFromModelId('deepseek-chat')).toBe('deepseek')
      expect(inferProviderFromModelId('mistral-large-latest')).toBe('mistral')
      expect(inferProviderFromModelId('llama-3.3-70b-versatile')).toBe('groq')
      expect(inferProviderFromModelId('meta-llama/Llama-3-70b')).toBe('together')
      expect(inferProviderFromModelId('llama3.2:latest')).toBe('ollama')
      expect(inferProviderFromModelId('qwen2.5:7b')).toBe('ollama')
    })
  })

  describe('executeModelPrompt', () => {
    it('returns error when provider is not enabled', async () => {
      const mockSupabase = createMockSupabase({ isProviderEnabled: false })
      const res = await executeModelPrompt(mockSupabase, 'acc-1', 'gpt-4o', 'Hello')
      expect(res.error).toBeDefined()
      expect(res.error?.code).toBe('provider_disabled')
    })

    it('returns error when credentials are missing', async () => {
      const mockSupabase = createMockSupabase({ hasCredentials: false })
      const res = await executeModelPrompt(mockSupabase, 'acc-1', 'gpt-4o', 'Hello')
      expect(res.error).toBeDefined()
      expect(res.error?.code).toBe('missing_credentials')
    })

    it('executes OpenAI model successfully and calculates cost', async () => {
      const mockSupabase = createMockSupabase()

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'Mocked OpenAI response' } }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 50,
            total_tokens: 150,
          },
        }),
      }) as unknown as typeof fetch

      const res = await executeModelPrompt(mockSupabase, 'acc-1', 'gpt-4o', 'Explain quantum computing', {
        temperature: 0.5,
        maxTokens: 500,
        systemPrompt: 'You are a physics professor.',
      })

      expect(res.error).toBeUndefined()
      expect(res.text).toBe('Mocked OpenAI response')
      expect(res.usage).toEqual({
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
      })
      expect(res.latencyMs).toBeGreaterThanOrEqual(1)
      expect(res.estimatedCostUsd).toBeCloseTo(0.00075, 5)
    })

    it('executes Anthropic model successfully with anthropic headers and payload', async () => {
      const mockSupabase = createMockSupabase()

      global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        expect(url).toContain('/messages')
        const headers = init?.headers as Record<string, string>
        expect(headers['x-api-key']).toBe('test-secret-key-123')
        expect(headers['anthropic-version']).toBe('2023-06-01')
        return {
          ok: true,
          json: async () => ({
            content: [{ text: 'Mocked Anthropic response' }],
            usage: {
              input_tokens: 80,
              output_tokens: 40,
            },
          }),
        }
      }) as unknown as typeof fetch

      const res = await executeModelPrompt(mockSupabase, 'acc-1', 'claude-3-5-sonnet', 'Hi')
      expect(res.error).toBeUndefined()
      expect(res.text).toBe('Mocked Anthropic response')
      expect(res.usage?.totalTokens).toBe(120)
    })
  })

  describe('runModelComparison', () => {
    it('executes single model mode when modelB is omitted', async () => {
      const mockSupabase = createMockSupabase()

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'Single response' } }],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
      }) as unknown as typeof fetch

      const comparison = await runModelComparison(
        mockSupabase,
        'acc-1',
        'Tell me a joke',
        'gpt-4o',
        undefined,
      )

      expect(comparison.mode).toBe('single')
      expect(comparison.modelA.modelId).toBe('gpt-4o')
      expect(comparison.modelA.text).toBe('Single response')
      expect(comparison.modelB).toBeUndefined()
      expect(comparison.deltas).toBeUndefined()
    })

    it('handles side-by-side comparison with deltas when both models succeed', async () => {
      const mockSupabase = createMockSupabase()

      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('api.openai.com')) {
          return {
            ok: true,
            json: async () => ({
              choices: [{ message: { content: 'Response from Model A' } }],
              usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
            }),
          }
        }
        return {
          ok: true,
          json: async () => ({
            content: [{ text: 'Response from Model B' }],
            usage: { input_tokens: 100, output_tokens: 50 },
          }),
        }
      }) as unknown as typeof fetch

      const res = await runModelComparison(
        mockSupabase,
        'acc-1',
        'Write a poem',
        'gpt-4o',
        'claude-3-5-sonnet',
      )

      expect(res.mode).toBe('comparison')
      expect(res.modelA.text).toBe('Response from Model A')
      expect(res.modelB?.text).toBe('Response from Model B')
      expect(res.deltas).toBeDefined()
      expect(res.deltas?.fasterModel).toMatch(/^[AB]$/)
      expect(typeof res.deltas?.latencyDeltaMs).toBe('number')
      expect(typeof res.deltas?.costDeltaUsd).toBe('number')
    })

    it('preserves Model A results when Model B fails with an error', async () => {
      const mockSupabase = createMockSupabase()

      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('api.openai.com')) {
          return {
            ok: true,
            json: async () => ({
              choices: [{ message: { content: 'Healthy response from Model A' } }],
              usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
            }),
          }
        }
        return {
          ok: false,
          status: 401,
          json: async () => ({
            error: { message: 'Invalid API key for Anthropic' },
          }),
        }
      }) as unknown as typeof fetch

      const res = await runModelComparison(
        mockSupabase,
        'acc-1',
        'Hello',
        'gpt-4o',
        'claude-3-5-sonnet',
      )

      expect(res.mode).toBe('comparison')
      expect(res.modelA.text).toBe('Healthy response from Model A')
      expect(res.modelA.error).toBeUndefined()
      expect(res.modelB?.text).toBe('')
      expect(res.modelB?.error).toBeDefined()
      expect(res.modelB?.error?.code).toBe('invalid_key')
      expect(res.deltas).toBeUndefined()
    })
  })
})
