// ============================================================
// WACRM Phase 12: CRM Team & Agent Performance Analytics
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentPerformanceItem, AgentPerformanceResult, DateRangeFilter } from './types'

export async function getAgentPerformanceAnalytics(
  supabase: SupabaseClient,
  accountId: string,
  filter: DateRangeFilter,
): Promise<AgentPerformanceResult> {
  const { startDate, endDate } = filter

  // 1. Fetch account members
  const agentMap = new Map<string, {
    agentId: string
    name: string
    email: string
    assignedCount: number
    resolvedCount: number
    firstResponseTotalSec: number
    firstResponseCount: number
    resolutionTotalMin: number
    resolutionCount: number
  }>()

  try {
    const { data: members } = await supabase
      .from('account_members')
      .select('user_id, role')
      .eq('account_id', accountId)

    if (members) {
      for (const m of members) {
        agentMap.set(m.user_id, {
          agentId: m.user_id,
          name: `Agent ${m.user_id.slice(0, 6)}`,
          email: `${m.user_id.slice(0, 8)}@wacrm.local`,
          assignedCount: 0,
          resolvedCount: 0,
          firstResponseTotalSec: 0,
          firstResponseCount: 0,
          resolutionTotalMin: 0,
          resolutionCount: 0,
        })
      }
    }
  } catch {
    // Non-blocking
  }

  // 2. Fetch conversations
  let unassignedCount = 0

  try {
    const { data: convs } = await supabase
      .from('conversations')
      .select('id, assigned_agent_id, status, first_reply_at, resolved_at, created_at')
      .eq('account_id', accountId)
      .gte('created_at', startDate)
      .lte('created_at', endDate)

    if (convs) {
      for (const c of convs) {
        if (!c.assigned_agent_id) {
          unassignedCount++
          continue
        }

        const agent = agentMap.get(c.assigned_agent_id) || {
          agentId: c.assigned_agent_id,
          name: `Agent ${c.assigned_agent_id.slice(0, 6)}`,
          email: `${c.assigned_agent_id.slice(0, 8)}@wacrm.local`,
          assignedCount: 0,
          resolvedCount: 0,
          firstResponseTotalSec: 0,
          firstResponseCount: 0,
          resolutionTotalMin: 0,
          resolutionCount: 0,
        }

        agent.assignedCount++
        if (c.status === 'resolved' || c.status === 'closed') {
          agent.resolvedCount++
        }

        if (c.first_reply_at && c.created_at) {
          const diffSec = (new Date(c.first_reply_at).getTime() - new Date(c.created_at).getTime()) / 1000
          if (diffSec >= 0) {
            agent.firstResponseTotalSec += diffSec
            agent.firstResponseCount++
          }
        }

        if (c.resolved_at && c.created_at) {
          const diffMin = (new Date(c.resolved_at).getTime() - new Date(c.created_at).getTime()) / (1000 * 60)
          if (diffMin >= 0) {
            agent.resolutionTotalMin += diffMin
            agent.resolutionCount++
          }
        }

        agentMap.set(c.assigned_agent_id, agent)
      }
    }
  } catch {
    // Non-blocking
  }

  // 3. Query total handoffs
  let totalHandoffs = 0
  try {
    const { count } = await supabase
      .from('contact_timeline_events')
      .select('*', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('event_type', 'handoff_requested')
      .gte('created_at', startDate)
      .lte('created_at', endDate)

    totalHandoffs = count || 0
  } catch {
    // Non-blocking
  }

  const agents: AgentPerformanceItem[] = Array.from(agentMap.values()).map((a) => ({
    agentId: a.agentId,
    name: a.name,
    email: a.email,
    assignedConversations: a.assignedCount,
    resolvedConversations: a.resolvedCount,
    avgFirstResponseSeconds:
      a.firstResponseCount > 0 ? Math.round(a.firstResponseTotalSec / a.firstResponseCount) : 0,
    avgResolutionMinutes:
      a.resolutionCount > 0 ? Math.round(a.resolutionTotalMin / a.resolutionCount) : 0,
  }))

  return {
    agents,
    unassignedConversations: unassignedCount,
    totalHandoffs,
  }
}

