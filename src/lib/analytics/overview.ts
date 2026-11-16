// ============================================================
// WACRM Phase 12: High-Level Analytics Overview Aggregator
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AnalyticsOverview, DateRangeFilter } from './types'
import { getConversationAnalytics } from './conversations'
import { getAiUsageAnalytics } from './ai'
import { getWorkflowAnalytics } from './workflows'

export async function getAnalyticsOverview(
  supabase: SupabaseClient,
  accountId: string,
  filter: DateRangeFilter,
): Promise<AnalyticsOverview> {
  // Query conversation, AI, and workflow analytics in parallel
  const [convResult, aiResult, wfResult] = await Promise.all([
    getConversationAnalytics(supabase, accountId, filter),
    getAiUsageAnalytics(supabase, accountId, filter),
    getWorkflowAnalytics(supabase, accountId, filter),
  ])

  let totalMessages = 0
  let inboundMessages = 0
  let outboundMessages = 0

  for (const v of convResult.volumeOverTime) {
    totalMessages += v.total
    inboundMessages += v.inbound
    outboundMessages += v.outbound
  }

  const totalConversations =
    convResult.statusBreakdown.open +
    convResult.statusBreakdown.pending +
    convResult.statusBreakdown.resolved +
    convResult.statusBreakdown.closed

  // Construct combined daily trend
  const dateMap = new Map<string, { conversations: number; messages: number; aiCost: number }>()

  for (const v of convResult.volumeOverTime) {
    const entry = dateMap.get(v.date) || { conversations: 0, messages: 0, aiCost: 0 }
    entry.messages += v.total
    dateMap.set(v.date, entry)
  }

  for (const a of aiResult.costOverTime) {
    const entry = dateMap.get(a.date) || { conversations: 0, messages: 0, aiCost: 0 }
    entry.aiCost += a.costUsd
    dateMap.set(a.date, entry)
  }

  const dailyTrend = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => ({
      date,
      conversations: val.conversations,
      messages: val.messages,
      aiCost: Number(val.aiCost.toFixed(6)),
    }))

  return {
    totalConversations,
    newConversations: convResult.statusBreakdown.open + convResult.statusBreakdown.pending,
    resolvedConversations: convResult.statusBreakdown.resolved + convResult.statusBreakdown.closed,
    openConversations: convResult.statusBreakdown.open,
    totalMessages,
    inboundMessages,
    outboundMessages,
    avgFirstResponseTimeSeconds: convResult.avgFirstResponseSeconds,
    avgResolutionTimeMinutes: convResult.avgResolutionMinutes,
    aiHandledConversations: convResult.aiHandledCount,
    humanHandoffs: convResult.handoffCount,
    workflowExecutions: wfResult.totalRuns,
    totalAiCostUsd: aiResult.reconciledCostUsd,
    totalAiTokens: aiResult.totalTokens,
    dailyTrend,
  }
}

