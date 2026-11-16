/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { claimCanaryProbeLease } from '@/lib/ai/routing/health'
import { reserveTurnBudget } from '@/lib/ai/routing/budget'
import { updateFencedRun, type FencingContext } from '@/lib/flows/engine'
import { recordAnalyticsEvent } from '@/lib/analytics/events'

describe('Security & Reliability Hardening (HARD-02): Concurrency Stress & High-Load Test Suite', () => {
  const accountId = '33333333-3333-3333-3333-333333333333'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ------------------------------------------------------------
  // 1. Circuit Breaker Canary Probe Lease Concurrency Stress
  // ------------------------------------------------------------
  it('Scenario 1: allows exactly one canary probe among 50 concurrent requests when circuit is cooling down', async () => {
    let leaseClaimed = false

    const mockDb: any = {
      rpc: vi.fn().mockImplementation((name: string) => {
        if (name === 'claim_canary_probe_lease') {
          if (!leaseClaimed) {
            leaseClaimed = true
            return Promise.resolve({ data: true, error: null }) // First winner claims lease
          }
          return Promise.resolve({ data: false, error: null }) // All subsequent concurrent probes fail
        }
        return Promise.resolve({ data: null, error: null })
      }),
    }

    // Fire 50 concurrent requests competing for canary probe lease
    const results = await Promise.all(
      Array.from({ length: 50 }, () => claimCanaryProbeLease(mockDb, accountId, 'deepseek')),
    )

    const winners = results.filter((won) => won === true)
    const losers = results.filter((won) => won === false)

    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(49)
    expect(mockDb.rpc).toHaveBeenCalledTimes(50)
  })

  // ------------------------------------------------------------
  // 2. Budget Reservation Concurrency Stress (Overspend Prevention)
  // ------------------------------------------------------------
  it('Scenario 2: strictly prevents monthly budget overspend under 20 concurrent reservation requests', async () => {
    const monthlyBudget = 10.0
    const currentSpend = 9.5
    let activeReservations = 0

    const mockDb: any = {
      rpc: vi.fn().mockImplementation((name: string, args: any) => {
        if (name === 'reserve_ai_turn_budget') {
          const estimatedCost = Number(args.p_estimated_cost_usd)
          // Atomic check: spend + activeReservations + estimatedCost <= monthlyBudget
          if (Number((currentSpend + activeReservations + estimatedCost).toFixed(4)) <= monthlyBudget) {
            activeReservations = Number((activeReservations + estimatedCost).toFixed(4))
            return Promise.resolve({
              data: [
                {
                  allowed: true,
                  current_monthly_spend: currentSpend,
                  active_reserved: activeReservations,
                  monthly_budget: monthlyBudget,
                },
              ],
              error: null,
            })
          }
          return Promise.resolve({
            data: [
              {
                allowed: false,
                current_monthly_spend: currentSpend,
                active_reserved: activeReservations,
                monthly_budget: monthlyBudget,
              },
            ],
            error: null,
          })
        }
        return Promise.resolve({ data: null, error: null })
      }),
    }

    // 20 concurrent turns each requesting $0.20 budget reservation
    // Remaining budget is $0.50, so exactly 2 requests can succeed ($0.40 total), and 18 must be rejected!
    const turnPromises = Array.from({ length: 20 }, (_, i) =>
      reserveTurnBudget(mockDb, {
        accountId,
        executionId: `exec-stress-${i}`,
        estimatedCostUsd: 0.2,
        monthlyBudgetUsd: monthlyBudget,
      })
        .then(() => ({ approved: true }))
        .catch((err) => ({ approved: false, error: err })),
    )

    const outcomes = await Promise.all(turnPromises)
    const approved = outcomes.filter((r) => r.approved)
    const rejected = outcomes.filter((r) => !r.approved)

    expect(approved).toHaveLength(2)
    expect(rejected).toHaveLength(18)
    expect(currentSpend + activeReservations).toBeLessThanOrEqual(monthlyBudget)
  })

  // ------------------------------------------------------------
  // 3. Workflow Monotonic Fencing Token Under Worker Stall & Recovery
  // ------------------------------------------------------------
  it('Scenario 3: monotonic fencing token rejects stale worker updates after secondary worker recovery', async () => {
    let currentDbSeq = 5

    const mockDb: any = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'flow_runs') {
          return {
            update: vi.fn().mockImplementation((payload: any) => {
              const filters: Record<string, any> = {}
              const queryBuilder: any = {
                eq: vi.fn().mockImplementation((field: string, val: any) => {
                  filters[field] = val
                  return queryBuilder
                }),
                select: vi.fn().mockImplementation(() => {
                  if (filters.status && filters.status !== 'active') {
                    return Promise.resolve({ data: [], error: null })
                  }
                  if (filters.transition_seq !== undefined && filters.transition_seq !== currentDbSeq) {
                    return Promise.resolve({ data: [], error: null })
                  }
                  if (typeof payload.transition_seq === 'number') {
                    currentDbSeq = payload.transition_seq
                  }
                  return Promise.resolve({
                    data: [{ id: filters.id || 'run-1', transition_seq: currentDbSeq }],
                    error: null,
                  })
                }),
              }
              return queryBuilder
            }),
          }
        }
        return {}
      }),
    }

    // Worker A owns token 5
    const workerAFencing: FencingContext = { leaseToken: 'worker-a-lease', fencingToken: 5 }
    // Worker B recovers run and advances token to 6
    currentDbSeq = 6

    // Stale Worker A resumes and tries to modify run state with stale token 5
    const staleResult = await updateFencedRun(
      mockDb,
      'run-1',
      { current_node_key: 'node_action_2', transition_seq: 6 },
      workerAFencing,
    )

    // Stale Worker A must be rejected
    expect(staleResult.success).toBe(false)
    expect(staleResult.nextFencingToken).toBeUndefined()

    // Valid Worker B with token 6 can update state
    const workerBFencing: FencingContext = { leaseToken: 'worker-b-lease', fencingToken: 6 }
    const validResult = await updateFencedRun(
      mockDb,
      'run-1',
      { current_node_key: 'node_action_3', transition_seq: 7 },
      workerBFencing,
    )

    expect(validResult.success).toBe(true)
    expect(validResult.nextFencingToken).toBe(7)
    expect(workerBFencing.fencingToken).toBe(7)
  })

  // ------------------------------------------------------------
  // 4. High-Volume Analytics Event Ingestion Deduplication
  // ------------------------------------------------------------
  it('Scenario 4: high-volume event ingestion deduplicates identical idempotency keys under concurrent bursts', async () => {
    const persistedKeys = new Set<string>()

    const mockDb: any = {
      rpc: vi.fn().mockImplementation((name: string, args: any) => {
        if (name === 'record_analytics_event') {
          const key = args.p_idempotency_key
          if (persistedKeys.has(key)) {
            // Already recorded: return existing ID without re-inserting
            return Promise.resolve({ data: `existing-${key}`, error: null })
          }
          persistedKeys.add(key)
          return Promise.resolve({ data: `new-${key}`, error: null })
        }
        return Promise.resolve({ data: null, error: null })
      }),
    }

    // 10 distinct event keys, each fired 5 times concurrently (50 total dispatches)
    const bursts = Array.from({ length: 10 }, (_, k) =>
      Array.from({ length: 5 }, () =>
        recordAnalyticsEvent(mockDb, {
          accountId,
          eventCategory: 'message',
          eventType: 'message_inbound',
          idempotencyKey: `burst-msg-key-${k}`,
        }),
      ),
    ).flat()

    const results = await Promise.all(bursts)
    expect(results).toHaveLength(50)
    expect(persistedKeys.size).toBe(10) // Exactly 10 unique events persisted!
  })
})
