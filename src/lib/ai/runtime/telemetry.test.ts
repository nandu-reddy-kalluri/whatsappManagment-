import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  calculateTurnCost,
  logRuntimeTelemetry,
  type LogRuntimeTelemetryInput,
} from './telemetry'
import type { ModelPricing } from '../models/catalog'
import type { SupabaseClient } from '@supabase/supabase-js'

describe('Central Agent Runtime: Financial Telemetry & Cost Accounting (Plan 04-01)', () => {
  const accountId = 'acc-telemetry-123'
  const executionId = 'exec-corr-456'

  const mockPricingGpt4o: ModelPricing = {
    modelId: 'openai:gpt-4o',
    inputPricePerMillion: 2.5,
    outputPricePerMillion: 10.0,
    cachedInputPricePerMillion: 1.25,
    currency: 'USD',
    effectiveDate: '2026-01-01T00:00:00Z',
    sourceUrl: 'https://openai.com/api/pricing',
    verifiedAt: '2026-03-01T00:00:00Z',
    isVerified: true,
    pricingTier: 'standard',
    verificationStatus: 'current',
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('calculateTurnCost', () => {
    it('computes mathematical cost accurately to 6 decimal places from provided pricing', async () => {
      // 1,000 prompt tokens @ $2.50/M = $0.002500
      // 500 completion tokens @ $10.00/M = $0.005000
      // Total = $0.007500
      const cost = await calculateTurnCost(
        'openai:gpt-4o',
        1000,
        500,
        undefined,
        mockPricingGpt4o,
      )

      expect(cost).toBe(0.0075)
    })

    it('calculates zero cost for local inference (Ollama)', async () => {
      const cost = await calculateTurnCost(
        'ollama:llama3',
        5000,
        2000,
      )

      expect(cost).toBe(0.0)
    })

    it('queries active pricing from current_model_pricing view when db is provided', async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  model_id: 'anthropic:claude-3-5-sonnet',
                  input_price_per_million: 3.0,
                  output_price_per_million: 15.0,
                  cached_input_price_per_million: null,
                  currency: 'USD',
                  effective_date: '2026-01-01',
                  source_url: 'https://anthropic.com/pricing',
                  verified_at: '2026-03-01',
                  is_verified: true,
                  pricing_tier: 'standard',
                  verification_status: 'current',
                },
                error: null,
              }),
            }),
          }),
        }),
      } as unknown as SupabaseClient

      // 1,000 prompt tokens @ $3.00/M = $0.003
      // 1,000 completion tokens @ $15.00/M = $0.015
      // Total = $0.018000
      const cost = await calculateTurnCost(
        'anthropic:claude-3-5-sonnet',
        1000,
        1000,
        mockDb,
      )

      expect(cost).toBe(0.018)
    })

    it('returns 0 when pricing query fails without throwing', async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockRejectedValue(new Error('Network outage')),
            }),
          }),
        }),
      } as unknown as SupabaseClient

      const cost = await calculateTurnCost(
        'unknown:model',
        1000,
        500,
        mockDb,
      )

      expect(cost).toBe(0)
    })
  })

  describe('logRuntimeTelemetry', () => {
    it('persists usage, latency, tokens, and cost into ai_usage_log with mode: agent_runtime', async () => {
      let insertedPayload: Record<string, unknown> | null = null

      const mockDb = {
        from: vi.fn().mockReturnValue({
          insert: vi.fn().mockImplementation((payload) => {
            insertedPayload = payload
            return Promise.resolve({ error: null })
          }),
        }),
      } as unknown as SupabaseClient

      const input: LogRuntimeTelemetryInput = {
        accountId,
        executionId,
        agentId: 'agent-uuid-1',
        agentVersionId: 'version-uuid-1',
        conversationId: 'conv-uuid-1',
        providerKey: 'openai',
        modelId: 'openai:gpt-4o',
        promptTokens: 1200,
        completionTokens: 350,
        latencyMs: 842.6,
        pricing: mockPricingGpt4o,
      }

      const res = await logRuntimeTelemetry(input, mockDb)

      expect(res.success).toBe(true)
      expect(res.costUsd).toBeGreaterThan(0)

      expect(insertedPayload).toBeDefined()
      const payload = insertedPayload as unknown as Record<string, unknown>

      expect(payload.account_id).toBe(accountId)
      expect(payload.execution_id).toBe(executionId)
      expect(payload.agent_id).toBe('agent-uuid-1')
      expect(payload.agent_version_id).toBe('version-uuid-1')
      expect(payload.conversation_id).toBe('conv-uuid-1')
      expect(payload.mode).toBe('agent_runtime')
      expect(payload.provider).toBe('openai')
      expect(payload.model).toBe('openai:gpt-4o')
      expect(payload.prompt_tokens).toBe(1200)
      expect(payload.completion_tokens).toBe(350)
      expect(payload.total_tokens).toBe(1550)
      expect(payload.latency_ms).toBe(843)
      expect(payload.cost_usd).toBe(res.costUsd)

      // Strict Privacy check: no prompt or sensitive text in payload
      expect(payload.prompt).toBeUndefined()
      expect(payload.response).toBeUndefined()
      expect(payload.api_key).toBeUndefined()
    })

    it('is fail-safe: never throws if the database returns an insert error', async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          insert: vi.fn().mockResolvedValue({
            error: { message: 'Database connection lost', code: 'PGRST500' },
          }),
        }),
      } as unknown as SupabaseClient

      const input: LogRuntimeTelemetryInput = {
        accountId,
        executionId,
        providerKey: 'openai',
        modelId: 'openai:gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
        latencyMs: 250,
        costUsd: 0.0005,
      }

      const res = await logRuntimeTelemetry(input, mockDb)

      expect(res.success).toBe(false)
      expect(res.error).toBe('Database connection lost')
      expect(res.costUsd).toBe(0.0005)
    })

    it('is fail-safe: never throws if the database client throws an exception', async () => {
      const mockDb = {
        from: vi.fn().mockReturnValue({
          insert: vi.fn().mockRejectedValue(new Error('Fatal network partition')),
        }),
      } as unknown as SupabaseClient

      const input: LogRuntimeTelemetryInput = {
        accountId,
        executionId,
        providerKey: 'openai',
        modelId: 'openai:gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
        latencyMs: 250,
        costUsd: 0.0005,
      }

      const res = await logRuntimeTelemetry(input, mockDb)

      expect(res.success).toBe(false)
      expect(res.error).toBe('Fatal network partition')
    })
  })
})
