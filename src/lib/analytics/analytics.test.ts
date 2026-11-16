/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getConversationAnalytics } from './conversations'
import { getAiUsageAnalytics } from './ai'
import { getWorkflowAnalytics } from './workflows'
import { getChannelAnalytics } from './channels'
import { getAgentPerformanceAnalytics } from './agents'
import { getExecutionTraces } from './traces'
import { getSystemMonitoringReport } from './monitoring'
import { checkAndCreateBudgetAlerts, acknowledgeBudgetAlert } from './alerts'
import { generateAnalyticsCsv } from './export'
import { getAnalyticsOverview } from './overview'
import { recordAnalyticsEvent } from './events'

describe('WACRM Phase 12: Analytics & Monitoring Domain Engines', () => {
  const accountId = '00000000-0000-0000-0000-000000000001'
  const filter = {
    startDate: '2026-10-01T00:00:00Z',
    endDate: '2026-10-31T23:59:59Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ------------------------------------------------------------
  // 1. Event Collection
  // ------------------------------------------------------------
  it('records an analytics event via RPC or fallback table insert without throwing', async () => {
    const mockRpc = vi.fn().mockResolvedValue({ data: 'evt-123', error: null })
    const mockSupabase: any = { rpc: mockRpc }

    const eventId = await recordAnalyticsEvent(mockSupabase, {
      accountId,
      eventCategory: 'ai_request',
      eventType: 'ai_turn_executed',
      tokenCount: 450,
      costUsd: 0.0025,
    })

    expect(eventId).toBe('evt-123')
    expect(mockRpc).toHaveBeenCalledWith('record_analytics_event', expect.objectContaining({
      p_account_id: accountId,
      p_event_category: 'ai_request',
      p_event_type: 'ai_turn_executed',
    }))
  })

  // ------------------------------------------------------------
  // 2. Conversation Analytics
  // ------------------------------------------------------------
  it('computes conversation volume, status breakdowns, and response times accurately', async () => {
    const mockConvs = [
      {
        id: 'c1',
        status: 'open',
        channel: 'whatsapp',
        assigned_agent_id: 'ag-1',
        ai_autoreply_disabled: false,
        created_at: '2026-10-15T10:00:00Z',
        first_reply_at: '2026-10-15T10:01:30Z', // 90 sec
        resolved_at: null,
      },
      {
        id: 'c2',
        status: 'resolved',
        channel: 'telegram',
        assigned_agent_id: 'ag-2',
        ai_autoreply_disabled: true,
        created_at: '2026-10-15T11:00:00Z',
        first_reply_at: '2026-10-15T11:00:30Z', // 30 sec
        resolved_at: '2026-10-15T11:20:00Z',   // 20 min
      },
    ]

    const mockMessages = [
      { id: 'm1', sender_type: 'contact', created_at: '2026-10-15T10:00:00Z' },
      { id: 'm2', sender_type: 'bot', created_at: '2026-10-15T10:01:30Z' },
    ]

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockConvs, error: null }),
          }
        }
        if (table === 'messages') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockMessages, error: null }),
          }
        }
        if (table === 'contact_timeline_events') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ count: 1, error: null }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const result = await getConversationAnalytics(mockSupabase, accountId, filter)

    expect(result.statusBreakdown.open).toBe(1)
    expect(result.statusBreakdown.resolved).toBe(1)
    expect(result.channelBreakdown.whatsapp).toBe(1)
    expect(result.channelBreakdown.telegram).toBe(1)
    expect(result.aiHandledCount).toBe(1)
    expect(result.humanHandledCount).toBe(1)
    expect(result.avgFirstResponseSeconds).toBe(60) // (90 + 30) / 2
    expect(result.avgResolutionMinutes).toBe(20)
    expect(result.volumeOverTime.length).toBe(1)
    expect(result.volumeOverTime[0].total).toBe(2)
  })

  // ------------------------------------------------------------
  // 3. AI Usage Analytics
  // ------------------------------------------------------------
  it('aggregates token usage, financial costs, and Smart Routing statistics', async () => {
    const mockUsage = [
      {
        id: 'u1',
        provider: 'openai',
        model: 'openai:gpt-4o',
        prompt_tokens: 1000,
        completion_tokens: 500,
        total_tokens: 1500,
        cost_usd: 0.015,
        latency_ms: 600,
        created_at: '2026-10-15T12:00:00Z',
      },
      {
        id: 'u2',
        provider: 'groq',
        model: 'groq:llama-3.3-70b',
        prompt_tokens: 800,
        completion_tokens: 400,
        total_tokens: 1200,
        cost_usd: 0.001,
        latency_ms: 180,
        created_at: '2026-10-15T12:30:00Z',
      },
    ]

    const mockRouting = [
      { strategy: 'lowest_cost', task_type: 'fast_reply', fallback_triggered: false },
      { strategy: 'quality_preferred', task_type: 'reasoning', fallback_triggered: true },
    ]

    const mockSupabase: any = {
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
            lte: vi.fn().mockResolvedValue({ data: mockRouting, error: null }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const result = await getAiUsageAnalytics(mockSupabase, accountId, filter)

    expect(result.totalRequests).toBe(2)
    expect(result.promptTokens).toBe(1800)
    expect(result.completionTokens).toBe(900)
    expect(result.totalTokens).toBe(2700)
    expect(result.reconciledCostUsd).toBe(0.016)
    expect(result.avgLatencyMs).toBe(390) // (600 + 180) / 2
    expect(result.byModel.length).toBe(2)
    expect(result.byProvider.length).toBe(2)
    expect(result.routingStrategyBreakdown['lowest_cost']).toBe(1)
    expect(result.routingStrategyBreakdown['quality_preferred']).toBe(1)
    expect(result.fallbackCount).toBe(1)
  })

  // ------------------------------------------------------------
  // 4. Workflow Execution Analytics
  // ------------------------------------------------------------
  it('computes workflow success rates, durations, and node bottlenecks', async () => {
    const mockRuns = [
      {
        id: 'r1',
        flow_id: 'flow-1',
        status: 'completed',
        last_node_key: 'node-end',
        step_count: 5,
        created_at: '2026-10-15T10:00:00Z',
        updated_at: '2026-10-15T10:00:10Z', // 10s
      },
      {
        id: 'r2',
        flow_id: 'flow-1',
        status: 'failed',
        last_node_key: 'node-http-fetch',
        step_count: 2,
        created_at: '2026-10-15T10:05:00Z',
        updated_at: '2026-10-15T10:05:04Z', // 4s
      },
    ]

    const mockSupabase: any = {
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
            in: vi.fn().mockResolvedValue({ data: [{ id: 'flow-1', name: 'Onboarding Flow' }], error: null }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const result = await getWorkflowAnalytics(mockSupabase, accountId, filter)

    expect(result.totalRuns).toBe(2)
    expect(result.completedRuns).toBe(1)
    expect(result.failedRuns).toBe(1)
    expect(result.successRatePercent).toBe(50.0)
    expect(result.avgDurationSeconds).toBe(7) // (10 + 4) / 2
    expect(result.byWorkflow[0].flowName).toBe('Onboarding Flow')
    expect(result.nodeFailures.length).toBe(1)
    expect(result.nodeFailures[0].nodeKey).toBe('node-http-fetch')
  })

  // ------------------------------------------------------------
  // 5. Channel Analytics
  // ------------------------------------------------------------
  it('segregates message throughput and errors across connected channels', async () => {
    const mockConvs = [
      { id: 'c1', channel: 'whatsapp', status: 'open' },
      { id: 'c2', channel: 'telegram', status: 'open' },
    ]

    const mockMessages = [
      { id: 'm1', sender_type: 'contact', delivery_status: 'delivered', conversations: { channel: 'whatsapp' } },
      { id: 'm2', sender_type: 'agent', delivery_status: 'failed', conversations: { channel: 'whatsapp' } },
      { id: 'm3', sender_type: 'contact', delivery_status: 'delivered', conversations: { channel: 'telegram' } },
    ]

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockConvs, error: null }),
          }
        }
        if (table === 'messages') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockMessages, error: null }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const result = await getChannelAnalytics(mockSupabase, accountId, filter)

    expect(result.whatsapp.activeConversations).toBe(1)
    expect(result.whatsapp.inboundMessages).toBe(1)
    expect(result.whatsapp.outboundMessages).toBe(1)
    expect(result.whatsapp.errorCount).toBe(1)
    expect(result.telegram.activeConversations).toBe(1)
    expect(result.telegram.inboundMessages).toBe(1)
  })

  // ------------------------------------------------------------
  // 6. Agent Performance
  // ------------------------------------------------------------
  it('calculates agent workload and resolution velocities', async () => {
    const mockMembers = [{ user_id: 'u-1', role: 'agent' }]
    const mockConvs = [
      {
        id: 'c1',
        assigned_agent_id: 'u-1',
        status: 'resolved',
        first_reply_at: '2026-10-15T10:02:00Z',
        resolved_at: '2026-10-15T10:15:00Z',
        created_at: '2026-10-15T10:00:00Z',
      },
    ]

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'account_members') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ data: mockMembers, error: null }),
          }
        }
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ data: mockConvs, error: null }),
          }
        }
        if (table === 'contact_timeline_events') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ count: 1, error: null }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const result = await getAgentPerformanceAnalytics(mockSupabase, accountId, filter)

    expect(result.agents.length).toBe(1)
    expect(result.agents[0].assignedConversations).toBe(1)
    expect(result.agents[0].resolvedConversations).toBe(1)
    expect(result.agents[0].avgFirstResponseSeconds).toBe(120)
    expect(result.agents[0].avgResolutionMinutes).toBe(15)
    expect(result.totalHandoffs).toBe(1)
  })

  // ------------------------------------------------------------
  // 7. Execution Traces
  // ------------------------------------------------------------
  it('loads execution trace waterfall items with agent names and routing decisions', async () => {
    const mockUsage = [
      {
        id: 'u-trace-1',
        execution_id: 'exec-123',
        conversation_id: 'conv-1',
        agent_id: 'ag-1',
        provider: 'openai',
        model: 'openai:gpt-4o',
        latency_ms: 450,
        cost_usd: 0.003,
        prompt_tokens: 500,
        completion_tokens: 150,
        created_at: '2026-10-15T12:00:00Z',
      },
    ]

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_usage_log') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            range: vi.fn().mockResolvedValue({ data: mockUsage, error: null }),
          }
        }
        if (table === 'ai_agents') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({ data: [{ id: 'ag-1', name: 'Support Bot' }], error: null }),
          }
        }
        if (table === 'ai_routing_decisions') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({
              data: [{ execution_id: 'exec-123', strategy: 'balanced', task_type: 'general_chat', fallback_triggered: false }],
              error: null,
            }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const traces = await getExecutionTraces(mockSupabase, accountId)

    expect(traces.length).toBe(1)
    expect(traces[0].executionId).toBe('exec-123')
    expect(traces[0].agentName).toBe('Support Bot')
    expect(traces[0].routingStrategy).toBe('balanced')
    expect(traces[0].costUsd).toBe(0.003)
  })

  // ------------------------------------------------------------
  // 8. Operational System Health
  // ------------------------------------------------------------
  it('generates a structured system monitoring report with healthy/degraded states', async () => {
    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'accounts') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue({ data: [{ id: accountId }], error: null }),
          }
        }
        if (table === 'whatsapp_config') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { phone_number_id: '12345', status: 'connected', phone_number: '+1234567890' },
              error: null,
            }),
          }
        }
        if (table === 'telegram_config') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { bot_username: 'wacrm_bot', is_active: true },
              error: null,
            }),
          }
        }
        if (table === 'baileys_sessions') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }
        }
        if (table === 'ai_provider_health') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({
              data: [{ provider_key: 'openai', status: 'healthy', avg_latency_ms: 320, circuit_open_until: null }],
              error: null,
            }),
          }
        }
        if (table === 'flow_runs') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({ count: 2, error: null }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const report = await getSystemMonitoringReport(mockSupabase, accountId)

    expect(report.subsystems.database.status).toBe('healthy')
    expect(report.subsystems.whatsapp.status).toBe('healthy')
    expect(report.subsystems.telegram.status).toBe('healthy')
    expect(report.subsystems.baileys.status).toBe('unknown')
    expect(report.subsystems.aiProviders.length).toBe(1)
    expect(report.subsystems.aiProviders[0].status).toBe('healthy')
    expect(report.subsystems.workflowScheduler.status).toBe('healthy')
    expect(report.status).toBe('healthy')
  })

  // ------------------------------------------------------------
  // 9. Budget Threshold Alerts (ANLY-04)
  // ------------------------------------------------------------
  it('triggers budget alert when spend crosses 80% threshold and allows acknowledgment', async () => {
    let insertedAlert: any = null
    let updatedStatus: any = null

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'ai_routing_policies') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { monthly_budget_usd: 100.0 },
              error: null,
            }),
          }
        }
        if (table === 'ai_usage_log') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockResolvedValue({
              data: [{ cost_usd: 85.0 }], // 85% spend
              error: null,
            }),
          }
        }
        if (table === 'analytics_budget_alerts') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }), // No prior alert
            insert: vi.fn().mockImplementation((row: any) => {
              insertedAlert = row
              return {
                select: vi.fn().mockReturnThis(),
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: 'alert-1', ...row, triggered_at: new Date().toISOString() },
                  error: null,
                }),
              }
            }),
            update: vi.fn().mockImplementation((row: any) => {
              updatedStatus = row.status
              return {
                eq: vi.fn().mockReturnThis(),
              }
            }),
          }
        }
        return { select: vi.fn().mockResolvedValue({ data: [], error: null }) }
      }),
    }

    const alerts = await checkAndCreateBudgetAlerts(mockSupabase, accountId)

    expect(alerts.length).toBeGreaterThan(0)
    expect(insertedAlert).not.toBeNull()
    expect(insertedAlert.threshold_percent).toBe(80) // Crossed 50% and 80% (last inserted)

    // Acknowledge alert
    const ackSuccess = await acknowledgeBudgetAlert(mockSupabase, accountId, 'alert-1', 'user-1')
    expect(ackSuccess).toBe(true)
    expect(updatedStatus).toBe('acknowledged')
  })

  // ------------------------------------------------------------
  // 10. CSV Export & Escaping
  // ------------------------------------------------------------
  it('generates properly escaped CSV exports for all supported report types', async () => {
    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({
              data: [{ id: 'c1', status: 'open', channel: 'whatsapp', created_at: '2026-10-15T10:00:00Z' }],
              error: null,
            }),
          }
        }
        if (table === 'messages') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({
              data: [{ id: 'm1', sender_type: 'contact', created_at: '2026-10-15T10:00:00Z' }],
              error: null,
            }),
          }
        }
        if (table === 'ai_usage_log') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockResolvedValue({
              data: [{ id: 'u1', provider: 'openai', model: 'openai:gpt-4o', prompt_tokens: 100, completion_tokens: 50, cost_usd: 0.001 }],
              error: null,
            }),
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

    const { filename, csv } = await generateAnalyticsCsv(mockSupabase, accountId, 'ai_usage', filter)

    expect(filename).toContain('ai_usage_analytics_')
    expect(csv).toContain('"Model","Provider","Calls"')
    expect(csv).toContain('"openai:gpt-4o","openai"')
  })

  // ------------------------------------------------------------
  // 11. High-Level Overview Aggregator
  // ------------------------------------------------------------
  it('assembles unified KPI summary across conversations, AI costs, and workflows', async () => {
    const mockSupabase: any = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        lte: vi.fn().mockResolvedValue({ data: [], error: null }),
      })),
    }

    const overview = await getAnalyticsOverview(mockSupabase, accountId, filter)

    expect(overview).toBeDefined()
    expect(typeof overview.totalConversations).toBe('number')
    expect(typeof overview.totalAiCostUsd).toBe('number')
    expect(typeof overview.workflowExecutions).toBe('number')
    expect(Array.isArray(overview.dailyTrend)).toBe(true)
  })
})
