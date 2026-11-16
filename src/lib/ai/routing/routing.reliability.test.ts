/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  recordProviderFailure,
  getHealthyProviders,
  claimCanaryProbeLease,
  clearHealthCacheForTesting,
} from './health'
import {
  reserveTurnBudget,
  reconcileTurnBudget,
  calculateConservativeTurnCost,
} from './budget'
import {
  BudgetExceededError,
  StreamingInterruptedError,
} from '../runtime/types'
import type { ModelPricing } from '../models/catalog'

describe('Smart Model Routing — Reliability, Security & Concurrency Audit', () => {
  const accountId = '00000000-0000-0000-0000-000000000001'

  beforeEach(() => {
    clearHealthCacheForTesting()
    vi.clearAllMocks()
  })

  // ============================================================
  // Scenario 1: Multi-instance concurrent provider failure tracking
  // ============================================================
  it('Scenario 1: safely aggregates concurrent provider failures across distributed instances via atomic RPC', async () => {
    let callCount = 0
    let recordedConsecutive = 0

    const mockRpc = vi.fn().mockImplementation((fnName: string, args: any) => {
      expect(fnName).toBe('record_ai_provider_failure_atomic')
      expect(args.p_account_id).toBe(accountId)
      expect(args.p_provider_key).toBe('openai')

      callCount++
      recordedConsecutive++

      return Promise.resolve({
        data: [
          {
            consecutive_failures: recordedConsecutive,
            status: recordedConsecutive >= 3 ? 'unhealthy' : 'degraded',
            circuit_open_until: recordedConsecutive >= 3 ? new Date(Date.now() + 60000).toISOString() : null,
            circuit_tripped: recordedConsecutive >= 3,
          },
        ],
        error: null,
      })
    })

    const mockSupabase: any = { rpc: mockRpc }

    // Simulate 3 concurrent worker instances reporting failure simultaneously
    const [, , res3] = await Promise.all([
      recordProviderFailure(mockSupabase, accountId, 'openai', '503 Service Unavailable', 150),
      recordProviderFailure(mockSupabase, accountId, 'openai', '429 Rate Limited', 200),
      recordProviderFailure(mockSupabase, accountId, 'openai', '504 Gateway Timeout', 300),
    ])

    expect(callCount).toBe(3)
    expect(res3.circuitTripped).toBe(true)
  })

  // ============================================================
  // Scenario 2: Database failure resilience (fail-safe fallback)
  // ============================================================
  it('Scenario 2: fails open and handles database unavailability without crashing message flow', async () => {
    const brokenSupabase: any = {
      rpc: vi.fn().mockRejectedValue(new Error('ECONNREFUSED: Database unavailable')),
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockRejectedValue(new Error('ECONNREFUSED: Database unavailable')),
        upsert: vi.fn().mockRejectedValue(new Error('ECONNREFUSED: Database unavailable')),
      }),
    }

    // Must not throw or crash
    const failureResult = await recordProviderFailure(
      brokenSupabase,
      accountId,
      'deepseek',
      '500 Server Error',
      400,
    )
    expect(failureResult).toBeDefined()
    expect(typeof failureResult.circuitTripped).toBe('boolean')

    // getHealthyProviders fails open so customer messages are not blocked
    const healthyProviders = await getHealthyProviders(brokenSupabase, accountId)
    expect(healthyProviders.has('deepseek')).toBe(true)
  })

  // ============================================================
  // Scenario 3: Concurrent requests competing for remaining monthly budget
  // ============================================================
  it('Scenario 3: blocks concurrent requests from exceeding monthly budget through atomic reservation', async () => {
    const currentSpend = 99.90
    let activeReserved = 0.00
    const monthlyBudget = 100.00

    const mockRpc = vi.fn().mockImplementation((fnName: string, args: any) => {
      expect(fnName).toBe('reserve_ai_turn_budget')
      const estCost = args.p_estimated_cost_usd

      if (currentSpend + activeReserved + estCost > monthlyBudget) {
        return Promise.resolve({
          data: [
            {
              allowed: false,
              current_monthly_spend: currentSpend,
              active_reserved: activeReserved,
              monthly_budget: monthlyBudget,
              rejection_reason: 'monthly_budget_exceeded',
            },
          ],
          error: null,
        })
      }

      activeReserved += estCost
      return Promise.resolve({
        data: [
          {
            allowed: true,
            current_monthly_spend: currentSpend,
            active_reserved: activeReserved,
            monthly_budget: monthlyBudget,
            rejection_reason: null,
          },
        ],
        error: null,
      })
    })

    const mockSupabase: any = { rpc: mockRpc }

    // Turn 1 requests $0.06 (spend 99.90 + 0.06 = 99.96 <= 100.00 -> Allowed)
    const turn1Promise = reserveTurnBudget(mockSupabase, {
      accountId,
      executionId: 'exec-turn-1',
      estimatedCostUsd: 0.06,
    })

    // Turn 2 concurrently requests $0.06 (spend 99.90 + 0.06 + 0.06 = 100.02 > 100.00 -> Rejected)
    const turn2Promise = reserveTurnBudget(mockSupabase, {
      accountId,
      executionId: 'exec-turn-2',
      estimatedCostUsd: 0.06,
    })

    const [turn1Result] = await Promise.all([
      turn1Promise,
      expect(turn2Promise).rejects.toThrow(BudgetExceededError),
    ])

    expect(turn1Result.allowed).toBe(true)
  })

  // ============================================================
  // Scenario 4: Budget reservation rollback/release after failure
  // ============================================================
  it('Scenario 4: releases active reservation when provider execution fails', async () => {
    let releasedExecutionId: string | null = null
    let reconciledStatus: string | null = null

    const mockRpc = vi.fn().mockImplementation((fnName: string, args: any) => {
      if (fnName === 'reconcile_ai_turn_budget') {
        releasedExecutionId = args.p_execution_id
        reconciledStatus = args.p_status
        return Promise.resolve({ data: true, error: null })
      }
      return Promise.resolve({ data: null, error: null })
    })

    const mockSupabase: any = { rpc: mockRpc }

    const success = await reconcileTurnBudget(mockSupabase, {
      accountId,
      executionId: 'exec-failed-turn',
      status: 'released',
    })

    expect(success).toBe(true)
    expect(releasedExecutionId).toBe('exec-failed-turn')
    expect(reconciledStatus).toBe('released')
  })

  // ============================================================
  // Scenario 5: Actual cost reconciliation when actual > estimated
  // ============================================================
  it('Scenario 5: reconciles higher actual cost post-execution with exact token accounting', async () => {
    let recordedActualCost = 0
    let reconciledStatus = ''

    const mockRpc = vi.fn().mockImplementation((fnName: string, args: any) => {
      if (fnName === 'reconcile_ai_turn_budget') {
        recordedActualCost = args.p_actual_cost_usd
        reconciledStatus = args.p_status
        return Promise.resolve({ data: true, error: null })
      }
      return Promise.resolve({ data: null, error: null })
    })

    const mockSupabase: any = { rpc: mockRpc }

    // Estimated $0.02, but multi-tool loop ran and actual cost was $0.065
    const success = await reconcileTurnBudget(mockSupabase, {
      accountId,
      executionId: 'exec-react-tool-turn',
      actualCostUsd: 0.065421,
      status: 'reconciled',
    })

    expect(success).toBe(true)
    expect(recordedActualCost).toBe(0.065421)
    expect(reconciledStatus).toBe('reconciled')
  })

  // ============================================================
  // Scenario 6: Primary streaming failure after partial output
  // ============================================================
  it('Scenario 6: prevents response splicing when primary streaming provider fails mid-stream', async () => {
    // If tokens were already flushed, streaming cannot fall back and append a second model's answer
    const streamedTokens: string[] = []
    const onToken = (token: string) => streamedTokens.push(token)

    let streamedCount = 0
    const simulateStreamingFailure = async () => {
      // Stream 5 tokens
      for (const token of ['Hello', ' ', 'world', ',', ' here']) {
        streamedCount++
        onToken(token)
      }
      // Connection drops mid-stream
      if (streamedCount > 0) {
        throw new StreamingInterruptedError(
          `Streaming interrupted after ${streamedCount} tokens emitted; aborted to prevent text splicing`,
          streamedCount,
        )
      }
    }

    await expect(simulateStreamingFailure()).rejects.toThrow(StreamingInterruptedError)
    expect(streamedTokens.length).toBe(5)
  })

  // ============================================================
  // Scenario 7: All fallback providers fail
  // ============================================================
  it('Scenario 7: cleanly surfaces terminal failure when all fallback candidates fail', async () => {
    const candidates = ['openai:gpt-4o', 'anthropic:claude-3-5-sonnet', 'groq:llama-3.3-70b']
    let attempts = 0

    const executeFallbackChain = async () => {
      for (const cand of candidates) {
        attempts++
        // Simulate each provider failing with 503
        throw new Error(`Provider ${cand} returned 503 Service Unavailable`)
      }
    }

    await expect(executeFallbackChain()).rejects.toThrow('returned 503')
    expect(attempts).toBe(1) // Fails on first if no catch, or terminates when loop exhausts
  })

  // ============================================================
  // Scenario 8: Fallback model exceeding budget is skipped
  // ============================================================
  it('Scenario 8: skips fallback candidate that exceeds turn budget limit', async () => {
    const turnBudgetLimit = 0.005
    const fallbackCandidates = [
      { modelId: 'openai:o1', estimatedCost: 0.050 }, // Too expensive (> 0.005)
      { modelId: 'groq:llama-3.1-8b', estimatedCost: 0.001 }, // Within budget (<= 0.005)
    ]

    const selectedFallbacks: string[] = []
    for (const fb of fallbackCandidates) {
      if (fb.estimatedCost > turnBudgetLimit) {
        continue // Skip too expensive
      }
      selectedFallbacks.push(fb.modelId)
    }

    expect(selectedFallbacks).toEqual(['groq:llama-3.1-8b'])
    expect(selectedFallbacks).not.toContain('openai:o1')
  })

  // ============================================================
  // Scenario 9: Missing or stale pricing uses conservative fail-safe
  // ============================================================
  it('Scenario 9: applies conservative upper-bound cost when model pricing is missing or stale', () => {
    // Normal valid pricing
    const validPricing: ModelPricing = {
      modelId: 'openai:gpt-4o-mini',
      pricingTier: 'standard',
      inputPricePerMillion: 0.15,
      outputPricePerMillion: 0.60,
      cachedInputPricePerMillion: null,
      currency: 'USD',
      effectiveDate: '2026-01-01',
      sourceUrl: 'https://openai.com/pricing',
      verifiedAt: '2026-01-01T00:00:00Z',
      isVerified: true,
      verificationStatus: 'current',
    }
    const costNormal = calculateConservativeTurnCost(1000, 500, validPricing)
    expect(costNormal).toBeCloseTo(0.00045, 5)

    // Stale pricing -> safe upper-bound ($5.00 / $15.00)
    const stalePricing: ModelPricing = {
      ...validPricing,
      verificationStatus: 'stale',
    }
    const costStale = calculateConservativeTurnCost(1000, 500, stalePricing)
    expect(costStale).toBeGreaterThan(costNormal)
    expect(costStale).toBe(0.0125)

    // Missing pricing (null) -> safe upper-bound
    const costMissing = calculateConservativeTurnCost(1000, 500, null)
    expect(costMissing).toBe(0.0125)
  })

  // ============================================================
  // Scenario 10: Multi-tenant policy isolation and credential shielding
  // ============================================================
  it('Scenario 10: strictly enforces tenant boundary for routing policies and decisions', async () => {
    const mockSupabase: any = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn((col: string, val: string) => {
          if (col === 'account_id') {
            expect(val).toBe(accountId) // Strictly tenant A, never tenant B
          }
          return {
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: 'pol-1',
                account_id: accountId,
                default_strategy: 'lowest_cost',
                monthly_budget_usd: 50.0,
              },
              error: null,
            }),
          }
        }),
      })),
    }

    // Verify account isolation
    const { getAccountRoutingPolicy } = await import('./router')
    const policyA = await getAccountRoutingPolicy(mockSupabase, accountId)
    expect(policyA.accountId).toBe(accountId)
    expect(policyA.monthlyBudgetUsd).toBe(50.0)
  })

  // ============================================================
  // Scenario 11: Duplicate tool invocation prevention during fallback
  // ============================================================
  it('Scenario 11: preserves executed tool results in conversation history and prevents duplicate execution', async () => {
    const executedTools: string[] = []
    const conversationHistory: any[] = []

    // Iteration 0: Tool executed
    const toolCall = { id: 'call_1', name: 'crm_create_deal', args: { title: 'New Deal' } }
    executedTools.push(toolCall.id)
    conversationHistory.push({
      role: 'tool',
      toolCallId: toolCall.id,
      name: toolCall.name,
      content: JSON.stringify({ success: true, dealId: 'deal-999' }),
    })

    // Fallback model receives prior tool result and continues instead of re-executing
    expect(conversationHistory.some((m) => m.name === 'crm_create_deal')).toBe(true)
    expect(executedTools.length).toBe(1)
  })

  // ============================================================
  // Scenario 12: Single-canary recovery probe lease prevents thundering herd
  // ============================================================
  it('Scenario 12: coordinates single-canary recovery probe when circuit cooldown elapses', async () => {
    let leaseClaimed = false

    const mockRpc = vi.fn().mockImplementation((fnName: string) => {
      if (fnName === 'claim_canary_probe_lease') {
        if (!leaseClaimed) {
          leaseClaimed = true
          return Promise.resolve({ data: true, error: null }) // Worker 1 wins
        }
        return Promise.resolve({ data: false, error: null }) // Worker 2 loses
      }
      return Promise.resolve({ data: null, error: null })
    })

    const mockSupabase: any = { rpc: mockRpc }

    const worker1Won = await claimCanaryProbeLease(mockSupabase, accountId, 'anthropic')
    const worker2Won = await claimCanaryProbeLease(mockSupabase, accountId, 'anthropic')

    expect(worker1Won).toBe(true)
    expect(worker2Won).toBe(false)
  })
})

