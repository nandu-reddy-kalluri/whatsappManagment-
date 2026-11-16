// ============================================================
// WACRM Phase 12: Secure Analytics CSV Export Utility
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { DateRangeFilter } from './types'
import { getConversationAnalytics } from './conversations'
import { getAiUsageAnalytics } from './ai'
import { getWorkflowAnalytics } from './workflows'
import { getAgentPerformanceAnalytics } from './agents'
import { getChannelAnalytics } from './channels'

export type ExportReportType = 'conversations' | 'ai_usage' | 'workflows' | 'agents' | 'channels'

/**
 * Escapes a single CSV value to guard against injection or broken formatting.
 * Implements strict CSV formula injection neutralization (OWASP) for =, +, -, @, \t, \r.
 */
function escapeCsvValue(val: unknown): string {
  if (val === null || val === undefined) return '""'
  let str = String(val)
  // CSV formula injection defense: prepend single quote to neutralize formula triggers
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`
  }
  // Double-quote wrap and escape any inner quotes
  return `"${str.replace(/"/g, '""')}"`
}

/**
 * Converts headers and row arrays into a formatted CSV string.
 */
function formatCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvValue).join(',')
  const bodyLines = rows.map((row) => row.map(escapeCsvValue).join(','))
  return [headerLine, ...bodyLines].join('\n')
}

/**
 * Generates an account-authorized, filter-scoped CSV export.
 */
export async function generateAnalyticsCsv(
  supabase: SupabaseClient,
  accountId: string,
  type: ExportReportType,
  filter: DateRangeFilter,
): Promise<{ filename: string; csv: string }> {
  const dateSuffix = new Date().toISOString().split('T')[0]

  switch (type) {
    case 'conversations': {
      const data = await getConversationAnalytics(supabase, accountId, filter)
      const headers = ['Date', 'Inbound Messages', 'Outbound Messages', 'Total Messages']
      const rows = data.volumeOverTime.map((d) => [d.date, d.inbound, d.outbound, d.total])
      return {
        filename: `conversation_analytics_${dateSuffix}.csv`,
        csv: formatCsv(headers, rows),
      }
    }

    case 'ai_usage': {
      const data = await getAiUsageAnalytics(supabase, accountId, filter)
      const headers = ['Model', 'Provider', 'Calls', 'Prompt Tokens', 'Completion Tokens', 'Total Tokens', 'Cost USD', 'Avg Latency (ms)']
      const rows = data.byModel.map((m) => [
        m.modelId,
        m.providerKey,
        m.calls,
        m.promptTokens,
        m.completionTokens,
        m.totalTokens,
        m.costUsd.toFixed(6),
        m.avgLatencyMs,
      ])
      return {
        filename: `ai_usage_analytics_${dateSuffix}.csv`,
        csv: formatCsv(headers, rows),
      }
    }

    case 'workflows': {
      const data = await getWorkflowAnalytics(supabase, accountId, filter)
      const headers = ['Flow Name', 'Flow ID', 'Runs', 'Success Rate (%)', 'Avg Duration (s)']
      const rows = data.byWorkflow.map((w) => [
        w.flowName,
        w.flowId,
        w.runs,
        w.successRate,
        w.avgDurationSeconds,
      ])
      return {
        filename: `workflow_analytics_${dateSuffix}.csv`,
        csv: formatCsv(headers, rows),
      }
    }

    case 'agents': {
      const data = await getAgentPerformanceAnalytics(supabase, accountId, filter)
      const headers = ['Agent Name', 'Email', 'Assigned Conversations', 'Resolved Conversations', 'Avg First Response (s)', 'Avg Resolution (min)']
      const rows = data.agents.map((a) => [
        a.name,
        a.email,
        a.assignedConversations,
        a.resolvedConversations,
        a.avgFirstResponseSeconds,
        a.avgResolutionMinutes,
      ])
      return {
        filename: `agent_performance_${dateSuffix}.csv`,
        csv: formatCsv(headers, rows),
      }
    }

    case 'channels': {
      const data = await getChannelAnalytics(supabase, accountId, filter)
      const headers = ['Channel', 'Inbound Messages', 'Outbound Messages', 'Active Conversations', 'Errors']
      const rows = [
        ['WhatsApp Cloud API', data.whatsapp.inboundMessages, data.whatsapp.outboundMessages, data.whatsapp.activeConversations, data.whatsapp.errorCount],
        ['Telegram Bot', data.telegram.inboundMessages, data.telegram.outboundMessages, data.telegram.activeConversations, data.telegram.errorCount],
        ['Baileys (Experimental)', data.baileys.inboundMessages, data.baileys.outboundMessages, data.baileys.activeConversations, data.baileys.errorCount],
      ]
      return {
        filename: `channel_analytics_${dateSuffix}.csv`,
        csv: formatCsv(headers, rows),
      }
    }

    default:
      throw new Error(`Unsupported export report type: ${type}`)
  }
}

