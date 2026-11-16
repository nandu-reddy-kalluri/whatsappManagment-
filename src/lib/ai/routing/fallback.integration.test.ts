/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  recordProviderFailure,
  recordProviderSuccess,
  getHealthyProviders,
  clearHealthCacheForTesting,
} from './health'

describe('Smart Model Routing — Circuit Breaker & Provider Health', () => {
  const accountId = 'acc-circuit-test'

  beforeEach(() => {
    clearHealthCacheForTesting()
  })

  it('trips circuit breaker after consecutive failures threshold', async () => {
    let upsertedRow: any = null

    const mockQuery: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: 'mock-rec-1',
          provider_key: 'openai',
          consecutive_failures: 2, // already at 2
          total_failures: 5,
          total_successes: 10,
          avg_latency_ms: 500,
        },
        error: null,
      }),
      update: vi.fn().mockImplementation((row: any) => {
        upsertedRow = row
        return {
          eq: vi.fn().mockResolvedValue({ error: null }),
        }
      }),
      upsert: vi.fn().mockImplementation((row: any) => {
        upsertedRow = row
        return Promise.resolve({ error: null })
      }),
    }

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        expect(table).toBe('ai_provider_health')
        return mockQuery
      }),
    }

    // 3rd failure trips the circuit
    await recordProviderFailure(
      mockSupabase,
      accountId,
      'openai',
      '429 Too Many Requests',
      250,
    )

    expect(upsertedRow).not.toBeNull()
    expect(upsertedRow.consecutive_failures).toBe(3)
    expect(upsertedRow.status).toBe('unhealthy')
    expect(upsertedRow.circuit_open_until).not.toBeNull()
  })

  it('resets circuit breaker on successful provider invocation', async () => {
    let updatedRow: any = null

    const mockQuery: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: 'mock-rec-2',
          provider_key: 'anthropic',
          consecutive_failures: 4,
          status: 'unhealthy',
          total_failures: 4,
          total_successes: 20,
          avg_latency_ms: 600,
        },
        error: null,
      }),
      update: vi.fn().mockImplementation((row: any) => {
        updatedRow = row
        return {
          eq: vi.fn().mockResolvedValue({ error: null }),
        }
      }),
      upsert: vi.fn().mockImplementation((row: any) => {
        updatedRow = row
        return Promise.resolve({ error: null })
      }),
    }

    const mockSupabase: any = {
      from: vi.fn(() => mockQuery),
    }

    await recordProviderSuccess(mockSupabase, accountId, 'anthropic', 450)

    expect(updatedRow).not.toBeNull()
    expect(updatedRow.consecutive_failures).toBe(0)
    expect(updatedRow.status).toBe('healthy')
    expect(updatedRow.circuit_open_until).toBeNull()
  })

  it('excludes tripped providers from healthy providers list', async () => {
    const futureDate = new Date(Date.now() + 60_000).toISOString()

    const mockSupabase: any = {
      from: vi.fn(() => {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({
            data: [
              {
                provider_key: 'deepseek',
                status: 'unhealthy',
                circuit_open_until: futureDate,
              },
            ],
            error: null,
          }),
        }
      }),
    }

    const healthy = await getHealthyProviders(mockSupabase, accountId)

    expect(healthy.has('deepseek')).toBe(false)
    expect(healthy.has('openai')).toBe(true)
    expect(healthy.has('anthropic')).toBe(true)
  })
})
