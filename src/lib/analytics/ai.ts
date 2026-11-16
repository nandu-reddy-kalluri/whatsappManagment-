// ============================================================
// WACRM Phase 12: AI Usage & Smart Model Routing Analytics
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AiUsageAnalyticsResult,
  DateRangeFilter,
  ModelUsageSummary,
  ProviderUsageSummary,
} from './types'

export async function getAiUsageAnalytics(
  supabase: SupabaseClient,
  accountId: string,
  filter: DateRangeFilter,
): Promise<AiUsageAnalyticsResult> {
  const { startDate, endDate } = filter

  // 1. Query ai_usage_log
  const { data: usageRows, error: usageErr } = await supabase
    .from('ai_usage_log')
    .select('id, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, latency_ms, created_at')
    .eq('account_id', accountId)
    .gte('created_at', startDate)
    .lte('created_at', endDate)

  if (usageErr) {
    console.warn('[analytics/ai] Failed to query ai_usage_log:', usageErr)
  }

  const safeRows = usageRows || []

  let promptTokens = 0
  let completionTokens = 0
  let totalTokens = 0
  let totalCostUsd = 0
  let totalLatencyMs = 0
  let latencySampleCount = 0

  const modelMap = new Map<string, {
    modelId: string
    providerKey: string
    calls: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    costUsd: number
    totalLatencyMs: number
  }>()

  const providerMap = new Map<string, {
    providerKey: string
    calls: number
    costUsd: number
    tokens: number
  }>()

  const dayMap = new Map<string, { costUsd: number; tokens: number; requests: number }>()

  for (const r of safeRows) {
    const pTokens = Number(r.prompt_tokens) || 0
    const cTokens = Number(r.completion_tokens) || 0
    const tTokens = Number(r.total_tokens) || (pTokens + cTokens)
    const cost = Number(r.cost_usd) || 0
    const lat = Number(r.latency_ms) || 0
    const prov = r.provider || 'openai'
    const mod = r.model || 'default'

    promptTokens += pTokens
    completionTokens += cTokens
    totalTokens += tTokens
    totalCostUsd += cost

    if (lat > 0) {
      totalLatencyMs += lat
      latencySampleCount++
    }

    // Model aggregation
    const modelKey = `${prov}:${mod}`
    const mEntry = modelMap.get(modelKey) || {
      modelId: mod,
      providerKey: prov,
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      totalLatencyMs: 0,
    }
    mEntry.calls++
    mEntry.promptTokens += pTokens
    mEntry.completionTokens += cTokens
    mEntry.totalTokens += tTokens
    mEntry.costUsd += cost
    mEntry.totalLatencyMs += lat
    modelMap.set(modelKey, mEntry)

    // Provider aggregation
    const pEntry = providerMap.get(prov) || {
      providerKey: prov,
      calls: 0,
      costUsd: 0,
      tokens: 0,
    }
    pEntry.calls++
    pEntry.costUsd += cost
    pEntry.tokens += tTokens
    providerMap.set(prov, pEntry)

    // Date aggregation
    const dateKey = r.created_at ? r.created_at.split('T')[0] : 'unknown'
    const dEntry = dayMap.get(dateKey) || { costUsd: 0, tokens: 0, requests: 0 }
    dEntry.costUsd += cost
    dEntry.tokens += tTokens
    dEntry.requests++
    dayMap.set(dateKey, dEntry)
  }

  const byModel: ModelUsageSummary[] = Array.from(modelMap.values()).map((m) => ({
    modelId: m.modelId,
    providerKey: m.providerKey,
    calls: m.calls,
    promptTokens: m.promptTokens,
    completionTokens: m.completionTokens,
    totalTokens: m.totalTokens,
    costUsd: Number(m.costUsd.toFixed(6)),
    avgLatencyMs: m.calls > 0 ? Math.round(m.totalLatencyMs / m.calls) : 0,
  }))

  const byProvider: ProviderUsageSummary[] = Array.from(providerMap.values()).map((p) => ({
    providerKey: p.providerKey,
    calls: p.calls,
    costUsd: Number(p.costUsd.toFixed(6)),
    tokens: p.tokens,
    failureCount: 0,
  }))

  const costOverTime = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => ({
      date,
      costUsd: Number(val.costUsd.toFixed(6)),
      tokens: val.tokens,
      requests: val.requests,
    }))

  const avgLatencyMs = latencySampleCount > 0 ? Math.round(totalLatencyMs / latencySampleCount) : 0

  // 2. Query Smart Routing Decisions for Strategy & Task breakdown
  const routingStrategyBreakdown: Record<string, number> = {}
  const taskClassificationBreakdown: Record<string, number> = {}
  let fallbackCount = 0

  try {
    const { data: routingRows } = await supabase
      .from('ai_routing_decisions')
      .select('strategy, task_type, fallback_triggered')
      .eq('account_id', accountId)
      .gte('created_at', startDate)
      .lte('created_at', endDate)

    if (routingRows) {
      for (const d of routingRows) {
        if (d.strategy) {
          routingStrategyBreakdown[d.strategy] = (routingStrategyBreakdown[d.strategy] || 0) + 1
        }
        if (d.task_type) {
          taskClassificationBreakdown[d.task_type] = (taskClassificationBreakdown[d.task_type] || 0) + 1
        }
        if (d.fallback_triggered) {
          fallbackCount++
        }
      }
    }
  } catch {
    // Non-blocking
  }

  return {
    totalRequests: safeRows.length,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd: Number(totalCostUsd.toFixed(6)),
    reconciledCostUsd: Number(totalCostUsd.toFixed(6)),
    avgLatencyMs,
    costOverTime,
    byModel,
    byProvider,
    routingStrategyBreakdown,
    taskClassificationBreakdown,
    fallbackCount,
  }
}

