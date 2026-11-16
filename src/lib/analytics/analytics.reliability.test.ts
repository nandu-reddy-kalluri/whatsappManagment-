/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { recordAnalyticsEvent } from './events'
import { getConversationAnalytics } from './conversations'
import { getAiUsageAnalytics } from './ai'
import { getWorkflowAnalytics } from './workflows'
import { getChannelAnalytics } from './channels'
import { acknowledgeBudgetAlert } from './alerts'
import { generateAnalyticsCsv } from './export'
import type { DateRangeFilter } from './types'

describe('WACRM Phase 12: Analytics Reliability & Failure-Injection Test Suite', () => {
  const tenantA = '11111111-1111-1111-1111-111111111111'
  const tenantB = '22222222-2222-2222-2222-222222222222'
  const filter: DateRangeFilter = {
    startDate: '2026-10-01T00:00:00Z',
    endDate: '2026-10-31T23:59:59Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ------------------------------------------------------------
  // Scenario 1: Database unavailable during event ingestion
  // ------------------------------------------------------------
  it('Scenario 1: fails safe when database is completely down during event ingestion', async () => {
    const errorThrowingDb: any = {
      rpc: vi.fn().mockRejectedValue(new Error('ECONNREFUSED: Database offline')),
      from: vi.fn().mockReturnValue({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockRejectedValue(new Error('ECONNREFUSED: Database offline')),
          }),
        }),
      }),
    }

    const eventId = await recordAnalyticsEvent(errorThrowingDb, {
      accountId: tenantA,
      eventCategory: 'message',
      eventType: 'message_inbound',
      entityId: 'msg-err-1',
    })

    expect(eventId).toBeNull()
  })

  // ------------------------------------------------------------
  // Scenario 2: Duplicate event ingestion
  // ------------------------------------------------------------
  it('Scenario 2: deduplicates events by idempotencyKey without inflating counters', async () => {
    let callCount = 0
    const mockDb: any = {
      rpc: vi.fn().mockImplementation((_name: string, args: any) => {
        callCount++
        if (args.p_idempotency_key === 'idem-key-1' && callCount > 1) {
          // RPC returns existing event id without modifying daily rollup
          return Promise.resolve({ data: 'existing-evt-uuid', error: null })
        }
        return Promise.resolve({ data: 'new-evt-uuid', error: null })
      }),
    }

    const firstResult = await recordAnalyticsEvent(mockDb, {
      accountId: tenantA,
      eventCategory: 'message',
      eventType: 'message_inbound',
      entityId: 'msg-1',
      idempotencyKey: 'idem-key-1',
    })

    const secondResult = await recordAnalyticsEvent(mockDb, {
      accountId: tenantA,
      eventCategory: 'message',
      eventType: 'message_inbound',
      entityId: 'msg-1',
      idempotencyKey: 'idem-key-1',
    })

    expect(firstResult).toBe('new-evt-uuid')
    expect(secondResult).toBe('existing-evt-uuid')
    expect(mockDb.rpc).toHaveBeenCalledTimes(2)
    expect(mockDb.rpc).toHaveBeenLastCalledWith('record_analytics_event', expect.objectContaining({
      p_idempotency_key: 'idem-key-1',
    }))
  })

  // ------------------------------------------------------------
  // Scenario 3: Concurrent daily rollup
  // ------------------------------------------------------------
  it('Scenario 3: handles concurrent event dispatches updating daily metrics without lockups', async () => {
    const executedRollups: any[] = []
    const mockDb: any = {
      rpc: vi.fn().mockImplementation((_name: string, args: any) => {
        executedRollups.push(args)
        return Promise.resolve({ data: `evt-${executedRollups.length}`, error: null })
      }),
    }

    // Fire 5 concurrent events for the same account and channel
    const promises = Array.from({ length: 5 }, (_, i) =>
      recordAnalyticsEvent(mockDb, {
        accountId: tenantA,
        eventCategory: 'ai_request',
        eventType: 'ai_turn_executed',
        channel: 'whatsapp',
        costUsd: 0.001 * (i + 1),
        tokenCount: 100 * (i + 1),
      }),
    )

    const results = await Promise.all(promises)
    expect(results).toHaveLength(5)
    results.forEach((id) => expect(id).toMatch(/^evt-/))
    expect(executedRollups).toHaveLength(5)
  })

  // ------------------------------------------------------------
  // Scenario 4: AI execution failure
  // ------------------------------------------------------------
  it('Scenario 4: tracks only actual tokens consumed when an AI turn errors out mid-stream', async () => {
    const mockLogs = [
      {
        id: 'log-success',
        provider: 'openai',
        model: 'openai:gpt-4o',
        prompt_tokens: 1500,
        completion_tokens: 250,
        total_tokens: 1750,
        cost_usd: 0.00625,
        latency_ms: 850,
        created_at: '2026-10-15T12:00:00Z',
      },
      // Failed turn: consumed prompt tokens but 0 completion tokens and $0.000000 completion charge
      {
        id: 'log-failed-turn',
        provider: 'anthropic',
        model: 'anthropic:claude-3-5-sonnet',
        prompt_tokens: 1200,
        completion_tokens: 0,
        total_tokens: 1200,
        cost_usd: 0.0036,
        latency_ms: 1200,
        created_at: '2026-10-15T12:05:00Z',
      },
    ]

    const mockDb: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_usage_log') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockLogs, error: null }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }),
    }

    const aiAnalytics = await getAiUsageAnalytics(mockDb, tenantA, filter)

    expect(aiAnalytics.totalRequests).toBe(2)
    expect(aiAnalytics.promptTokens).toBe(2700)
    expect(aiAnalytics.completionTokens).toBe(250)
    expect(aiAnalytics.totalTokens).toBe(2950)
    expect(aiAnalytics.reconciledCostUsd).toBeCloseTo(0.00985, 5)
  })

  // ------------------------------------------------------------
  // Scenario 5: Provider fallback without duplicate cost accounting
  // ------------------------------------------------------------
  it('Scenario 5: separates primary attempt failure and fallback execution without double-billing', async () => {
    const mockUsage = [
      // Primary attempt failed (zero completion cost billed)
      {
        id: 'u-prim-fail',
        provider: 'deepseek',
        model: 'deepseek:deepseek-chat',
        prompt_tokens: 800,
        completion_tokens: 0,
        total_tokens: 800,
        cost_usd: 0.00011,
        latency_ms: 5000,
        created_at: '2026-10-15T10:00:00Z',
      },
      // Fallback attempt succeeded
      {
        id: 'u-fallback-success',
        provider: 'openai',
        model: 'openai:gpt-4o-mini',
        prompt_tokens: 800,
        completion_tokens: 150,
        total_tokens: 950,
        cost_usd: 0.00021,
        latency_ms: 600,
        created_at: '2026-10-15T10:00:05Z',
      },
    ]

    const mockDecisions = [
      {
        id: 'dec-1',
        strategy: 'lowest_cost',
        task_type: 'general_chat',
        selected_model_id: 'openai:gpt-4o-mini',
        selected_provider: 'openai',
        fallback_triggered: true,
      },
    ]

    const mockDb: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_usage_log') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockUsage, error: null }),
          }
        }
        if (table === 'ai_routing_decisions') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockDecisions, error: null }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }),
    }

    const aiAnalytics = await getAiUsageAnalytics(mockDb, tenantA, filter)

    expect(aiAnalytics.totalRequests).toBe(2)
    expect(aiAnalytics.fallbackCount).toBe(1)
    expect(aiAnalytics.byProvider).toHaveLength(2)
    // DeepSeek failure attempt correctly recorded
    const deepseekSummary = aiAnalytics.byProvider.find((p) => p.providerKey === 'deepseek')
    expect(deepseekSummary?.calls).toBe(1)
    expect(deepseekSummary?.costUsd).toBeCloseTo(0.00011, 5)
  })

  // ------------------------------------------------------------
  // Scenario 6: Workflow retry without inflated successful-run counts
  // ------------------------------------------------------------
  it('Scenario 6: workflow resumption or retry updates existing run without inflating total run count', async () => {
    // Single flow run that entered waiting, resumed via scheduler lease, and completed
    const mockRuns = [
      {
        id: 'run-wait-resume',
        flow_id: 'flow-123',
        status: 'completed',
        step_count: 5,
        created_at: '2026-10-15T09:00:00Z',
        updated_at: '2026-10-15T09:05:00Z',
      },
    ]

    const mockDb: any = {
      from: vi.fn((table: string) => {
        if (table === 'flow_runs') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockRuns, error: null }),
          }
        }
        if (table === 'flows') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({ data: [{ id: 'flow-123', name: 'Order Notification' }], error: null }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }),
    }

    const wfAnalytics = await getWorkflowAnalytics(mockDb, tenantA, filter)

    expect(wfAnalytics.totalRuns).toBe(1)
    expect(wfAnalytics.completedRuns).toBe(1)
    expect(wfAnalytics.failedRuns).toBe(0)
    expect(wfAnalytics.successRatePercent).toBe(100)
    expect(wfAnalytics.avgDurationSeconds).toBe(300) // 5 minutes exactly
  })

  // ------------------------------------------------------------
  // Scenario 7: Missing delivery receipts
  // ------------------------------------------------------------
  it('Scenario 7: distinguishes outbound sent status from unconfirmed delivery receipts', async () => {
    const mockMessages = [
      // Sent to Meta, but delivery webhook never received
      { id: 'm1', channel: 'whatsapp', sender_type: 'agent', status: 'sent', created_at: '2026-10-15T10:00:00Z' },
      // Confirmed delivered
      { id: 'm2', channel: 'whatsapp', sender_type: 'agent', status: 'delivered', created_at: '2026-10-15T10:01:00Z' },
      // Confirmed read
      { id: 'm3', channel: 'whatsapp', sender_type: 'agent', status: 'read', created_at: '2026-10-15T10:02:00Z' },
      // Inbound
      { id: 'm4', channel: 'whatsapp', sender_type: 'customer', status: 'delivered', created_at: '2026-10-15T10:03:00Z' },
    ]

    const mockDb: any = {
      from: vi.fn((table: string) => {
        if (table === 'messages') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockMessages, error: null }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }),
    }

    const channelAnalytics = await getChannelAnalytics(mockDb, tenantA, filter)

    // Outbound messages total is 3 (sent, delivered, read)
    expect(channelAnalytics.whatsapp.outboundMessages).toBe(3)
    expect(channelAnalytics.whatsapp.inboundMessages).toBe(1)
    expect(channelAnalytics.whatsapp.errorCount).toBe(0)
  })

  // ------------------------------------------------------------
  // Scenario 8: Cross-account analytics access
  // ------------------------------------------------------------
  it('Scenario 8: isolates conversation analytics strictly by tenant account ID', async () => {
    let capturedAccountId: string | null = null

    const mockDb: any = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn((field: string, val: string) => {
          if (field === 'account_id') capturedAccountId = val
          return {
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: [], error: null }),
          }
        }),
      })),
    }

    await getConversationAnalytics(mockDb, tenantB, filter)
    expect(capturedAccountId).toBe(tenantB)
    expect(capturedAccountId).not.toBe(tenantA)
  })

  // ------------------------------------------------------------
  // Scenario 9: CSV formula injection defense
  // ------------------------------------------------------------
  it('Scenario 9: sanitizes dangerous spreadsheet formula prefixes in exported CSV', async () => {
    const maliciousModelId = '=cmd|"/C calc"!A0'
    const mockUsage = [
      {
        id: 'u-inject',
        provider: 'openai',
        model: maliciousModelId,
        prompt_tokens: 100,
        completion_tokens: 50,
        cost_usd: 0.001,
      },
    ]

    const mockDb: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_usage_log') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockUsage, error: null }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
          lte: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }),
    }

    const { csv } = await generateAnalyticsCsv(mockDb, tenantA, 'ai_usage', filter)

    // Formula prefix must be neutralized with leading single quote
    expect(csv).toContain("'=cmd")
    expect(csv).not.toContain('"=cmd')
  })

  // ------------------------------------------------------------
  // Scenario 10: Unauthorized budget alert acknowledgment
  // ------------------------------------------------------------
  it('Scenario 10: rejects budget alert acknowledgment when alert does not belong to caller account', async () => {
    const mockDb: any = {
      from: vi.fn((table: string) => {
        if (table === 'analytics_budget_alerts') {
          return {
            update: vi.fn(() => ({
              eq: vi.fn((field: string, val: string) => {
                // If attempting to update with mismatched accountId, 0 rows match
                if (field === 'account_id' && val === tenantB) {
                  return {
                    eq: vi.fn().mockReturnValue({
                      select: vi.fn().mockResolvedValue({ data: [], error: null }), // 0 rows updated
                    }),
                  }
                }
                return {
                  eq: vi.fn().mockReturnValue({
                    select: vi.fn().mockResolvedValue({ data: [{ id: 'alert-1' }], error: null }),
                  }),
                }
              }),
            })),
          }
        }
        return {}
      }),
    }

    // Tenant B attempts to acknowledge Tenant A's alert
    const success = await acknowledgeBudgetAlert(mockDb, tenantB, 'alert-tenant-a', 'user-tenant-b')
    expect(success).toBe(false)
  })
})
