// ============================================================
// WACRM Phase 12: Visual Workflow Execution Analytics
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { DateRangeFilter, WorkflowAnalyticsResult } from './types'

export async function getWorkflowAnalytics(
  supabase: SupabaseClient,
  accountId: string,
  filter: DateRangeFilter,
): Promise<WorkflowAnalyticsResult> {
  const { startDate, endDate } = filter

  // 1. Fetch flow runs in date range
  const { data: runs, error: runErr } = await supabase
    .from('flow_runs')
    .select('id, flow_id, status, last_node_key, step_count, created_at, updated_at')
    .eq('account_id', accountId)
    .gte('created_at', startDate)
    .lte('created_at', endDate)

  if (runErr) {
    console.warn('[analytics/workflows] Failed to query flow_runs:', runErr)
  }

  const safeRuns = runs || []

  let completedRuns = 0
  let failedRuns = 0
  let cancelledRuns = 0
  let waitingRuns = 0
  let runningRuns = 0
  let totalDurationSeconds = 0
  let durationSampleCount = 0

  const flowMap = new Map<string, { runs: number; completed: number; totalDuration: number }>()
  const dateMap = new Map<string, { runs: number; failed: number }>()
  const nodeFailureMap = new Map<string, number>()

  for (const r of safeRuns) {
    const st = r.status || 'running'

    if (st === 'completed') {
      completedRuns++
    } else if (st === 'failed') {
      failedRuns++
      if (r.last_node_key) {
        nodeFailureMap.set(r.last_node_key, (nodeFailureMap.get(r.last_node_key) || 0) + 1)
      }
    } else if (st === 'cancelled') {
      cancelledRuns++
    } else if (st === 'waiting') {
      waitingRuns++
    } else {
      runningRuns++
    }

    // Duration calculation
    if (r.created_at && r.updated_at && (st === 'completed' || st === 'failed')) {
      const durSec = (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) / 1000
      if (durSec >= 0) {
        totalDurationSeconds += durSec
        durationSampleCount++
      }
    }

    // Per-flow aggregation
    const fId = r.flow_id || 'unknown'
    const fEntry = flowMap.get(fId) || { runs: 0, completed: 0, totalDuration: 0 }
    fEntry.runs++
    if (st === 'completed') fEntry.completed++
    if (r.created_at && r.updated_at) {
      const dur = Math.max(0, (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) / 1000)
      fEntry.totalDuration += dur
    }
    flowMap.set(fId, fEntry)

    // Date aggregation
    const dayKey = r.created_at ? r.created_at.split('T')[0] : 'unknown'
    const dEntry = dateMap.get(dayKey) || { runs: 0, failed: 0 }
    dEntry.runs++
    if (st === 'failed') dEntry.failed++
    dateMap.set(dayKey, dEntry)
  }

  const totalRuns = safeRuns.length
  const successRatePercent = totalRuns > 0 ? Number(((completedRuns / totalRuns) * 100).toFixed(1)) : 0
  const avgDurationSeconds = durationSampleCount > 0 ? Math.round(totalDurationSeconds / durationSampleCount) : 0

  // 2. Fetch flow names for flowMap keys
  const flowIds = Array.from(flowMap.keys()).filter((id) => id !== 'unknown')
  const flowNameMap = new Map<string, string>()

  if (flowIds.length > 0) {
    try {
      const { data: flowRows } = await supabase
        .from('flows')
        .select('id, name')
        .eq('account_id', accountId)
        .in('id', flowIds)

      if (flowRows) {
        for (const fl of flowRows) {
          flowNameMap.set(fl.id, fl.name)
        }
      }
    } catch {
      // Non-blocking
    }
  }

  const byWorkflow = Array.from(flowMap.entries()).map(([flowId, stat]) => ({
    flowId,
    flowName: flowNameMap.get(flowId) || `Flow ${flowId.slice(0, 8)}`,
    runs: stat.runs,
    successRate: stat.runs > 0 ? Number(((stat.completed / stat.runs) * 100).toFixed(1)) : 0,
    avgDurationSeconds: stat.runs > 0 ? Math.round(stat.totalDuration / stat.runs) : 0,
  }))

  const runsOverTime = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => ({
      date,
      runs: val.runs,
      failed: val.failed,
    }))

  const nodeFailures = Array.from(nodeFailureMap.entries())
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10)
    .map(([nodeKey, failureCount]) => ({
      nodeKey,
      nodeType: 'action',
      failureCount,
    }))

  return {
    totalRuns,
    completedRuns,
    failedRuns,
    cancelledRuns,
    waitingRuns,
    runningRuns,
    successRatePercent,
    avgDurationSeconds,
    runsOverTime,
    byWorkflow,
    nodeFailures,
  }
}

