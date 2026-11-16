import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AnalyticsOverviewTab } from './analytics-overview-tab'
import { AiUsageAnalyticsTab } from './ai-usage-analytics-tab'
import { WorkflowAnalyticsTab } from './workflow-analytics-tab'
import { ChannelAnalyticsTab } from './channel-analytics-tab'
import { AgentPerformanceTab } from './agent-performance-tab'
import type {
  AnalyticsOverview,
  AiUsageAnalyticsResult,
  WorkflowAnalyticsResult,
  ChannelAnalyticsResult,
  AgentPerformanceResult,
} from '@/lib/analytics/types'

describe('WACRM Phase 12: Analytics Frontend Components', () => {
  it('renders AnalyticsOverviewTab with formatted KPI cards', () => {
    const mockData: AnalyticsOverview = {
      totalConversations: 150,
      newConversations: 50,
      resolvedConversations: 90,
      openConversations: 10,
      totalMessages: 1200,
      inboundMessages: 650,
      outboundMessages: 550,
      avgFirstResponseTimeSeconds: 45,
      avgResolutionTimeMinutes: 18,
      aiHandledConversations: 110,
      humanHandoffs: 15,
      workflowExecutions: 85,
      totalAiCostUsd: 1.2543,
      totalAiTokens: 125000,
      dailyTrend: [{ date: '2026-10-15', conversations: 12, messages: 95, aiCost: 0.12 }],
    }

    const html = renderToStaticMarkup(<AnalyticsOverviewTab data={mockData} loading={false} />)

    expect(html).toContain('150')
    expect(html).toContain('1,200')
    expect(html).toContain('45s')
    expect(html).toContain('18m')
    expect(html).toContain('$1.2543')
  })

  it('renders AiUsageAnalyticsTab with model breakdowns and smart routing insights', () => {
    const mockData: AiUsageAnalyticsResult = {
      totalRequests: 80,
      promptTokens: 40000,
      completionTokens: 20000,
      totalTokens: 60000,
      estimatedCostUsd: 0.45,
      reconciledCostUsd: 0.45,
      avgLatencyMs: 420,
      costOverTime: [{ date: '2026-10-15', costUsd: 0.45, tokens: 60000, requests: 80 }],
      byModel: [
        {
          modelId: 'openai:gpt-4o',
          providerKey: 'openai',
          calls: 50,
          promptTokens: 25000,
          completionTokens: 15000,
          totalTokens: 40000,
          costUsd: 0.35,
          avgLatencyMs: 650,
        },
      ],
      byProvider: [{ providerKey: 'openai', calls: 50, costUsd: 0.35, tokens: 40000, failureCount: 0 }],
      routingStrategyBreakdown: { lowest_cost: 30, balanced: 50 },
      taskClassificationBreakdown: { general_chat: 40, coding: 10 },
      fallbackCount: 2,
    }

    const html = renderToStaticMarkup(<AiUsageAnalyticsTab data={mockData} loading={false} />)

    expect(html).toContain('openai:gpt-4o')
    expect(html).toContain('$0.4500')
    expect(html).toContain('lowest cost')
    expect(html).toContain('30 decisions')
  })

  it('renders WorkflowAnalyticsTab with success rates and durations', () => {
    const mockData: WorkflowAnalyticsResult = {
      totalRuns: 20,
      completedRuns: 18,
      failedRuns: 2,
      cancelledRuns: 0,
      waitingRuns: 1,
      runningRuns: 1,
      successRatePercent: 90.0,
      avgDurationSeconds: 12,
      runsOverTime: [{ date: '2026-10-15', runs: 20, failed: 2 }],
      byWorkflow: [
        {
          flowId: 'fl-1',
          flowName: 'Customer Welcome',
          runs: 20,
          successRate: 90.0,
          avgDurationSeconds: 12,
        },
      ],
      nodeFailures: [{ nodeKey: 'http_fetch_1', nodeType: 'action', failureCount: 2 }],
    }

    const html = renderToStaticMarkup(<WorkflowAnalyticsTab data={mockData} loading={false} />)

    expect(html).toContain('Customer Welcome')
    expect(html).toContain('90%')
    expect(html).toContain('12s')
  })

  it('renders ChannelAnalyticsTab with multi-channel metrics', () => {
    const mockData: ChannelAnalyticsResult = {
      whatsapp: { inboundMessages: 300, outboundMessages: 250, activeConversations: 12, errorCount: 0 },
      telegram: { inboundMessages: 150, outboundMessages: 140, activeConversations: 5, errorCount: 1 },
      baileys: { inboundMessages: 50, outboundMessages: 40, activeConversations: 2, errorCount: 0 },
    }

    const html = renderToStaticMarkup(<ChannelAnalyticsTab data={mockData} loading={false} />)

    expect(html).toContain('WhatsApp Cloud API')
    expect(html).toContain('Telegram Bot API')
    expect(html).toContain('Baileys WhatsApp Web')
  })

  it('renders AgentPerformanceTab with team workload statistics', () => {
    const mockData: AgentPerformanceResult = {
      agents: [
        {
          agentId: 'ag-1',
          name: 'Sarah Connor',
          email: 'sarah@wacrm.local',
          assignedConversations: 25,
          resolvedConversations: 20,
          avgFirstResponseSeconds: 50,
          avgResolutionMinutes: 14,
        },
      ],
      unassignedConversations: 4,
      totalHandoffs: 6,
    }

    const html = renderToStaticMarkup(<AgentPerformanceTab data={mockData} loading={false} />)

    expect(html).toContain('Sarah Connor')
    expect(html).toContain('sarah@wacrm.local')
    expect(html).toContain('25')
    expect(html).toContain('20')
  })
})
