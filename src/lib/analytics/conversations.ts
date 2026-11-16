// ============================================================
// WACRM Phase 12: Conversation Analytics Engine
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ConversationAnalyticsResult, DateRangeFilter } from './types'

export async function getConversationAnalytics(
  supabase: SupabaseClient,
  accountId: string,
  filter: DateRangeFilter,
): Promise<ConversationAnalyticsResult> {
  const { startDate, endDate, channel, agentId } = filter

  // 1. Fetch conversations in date range
  let convQuery = supabase
    .from('conversations')
    .select('id, status, channel, assigned_agent_id, ai_autoreply_disabled, first_reply_at, resolved_at, created_at')
    .eq('account_id', accountId)
    .gte('created_at', startDate)
    .lte('created_at', endDate)

  if (channel && channel !== 'all') {
    convQuery = convQuery.eq('channel', channel)
  }
  if (agentId) {
    convQuery = convQuery.eq('assigned_agent_id', agentId)
  }

  const { data: convs, error: convErr } = await convQuery

  if (convErr) {
    console.warn('[analytics/conversations] Query error:', convErr)
  }

  const safeConvs = convs || []

  // Status breakdown
  const statusBreakdown = {
    open: 0,
    pending: 0,
    resolved: 0,
    closed: 0,
  }

  // Channel breakdown
  const channelBreakdown = {
    whatsapp: 0,
    telegram: 0,
    baileys: 0,
    inbox: 0,
  }

  let firstResponseTotalSeconds = 0
  let firstResponseCount = 0
  let resolutionTotalMinutes = 0
  let resolutionCount = 0
  let aiHandledCount = 0
  let humanHandledCount = 0

  for (const c of safeConvs) {
    // Status
    const st = (c.status || 'open') as keyof typeof statusBreakdown
    if (st in statusBreakdown) {
      statusBreakdown[st]++
    }

    // Channel
    const ch = (c.channel || 'whatsapp') as keyof typeof channelBreakdown
    if (ch in channelBreakdown) {
      channelBreakdown[ch]++
    }

    // AI vs human
    if (c.ai_autoreply_disabled) {
      humanHandledCount++
    } else {
      aiHandledCount++
    }

    // First response time
    if (c.first_reply_at && c.created_at) {
      const diffSec = (new Date(c.first_reply_at).getTime() - new Date(c.created_at).getTime()) / 1000
      if (diffSec >= 0) {
        firstResponseTotalSeconds += diffSec
        firstResponseCount++
      }
    }

    // Resolution time
    if (c.resolved_at && c.created_at) {
      const diffMin = (new Date(c.resolved_at).getTime() - new Date(c.created_at).getTime()) / (1000 * 60)
      if (diffMin >= 0) {
        resolutionTotalMinutes += diffMin
        resolutionCount++
      }
    }
  }

  const avgFirstResponseSeconds =
    firstResponseCount > 0 ? Math.round(firstResponseTotalSeconds / firstResponseCount) : 0
  const avgResolutionMinutes =
    resolutionCount > 0 ? Math.round(resolutionTotalMinutes / resolutionCount) : 0

  // 2. Query messages for volume trends
  const msgQuery = supabase
    .from('messages')
    .select('id, sender_type, created_at')
    .eq('account_id', accountId)
    .gte('created_at', startDate)
    .lte('created_at', endDate)

  const { data: msgs } = await msgQuery
  const safeMsgs = msgs || []

  const dateMap = new Map<string, { inbound: number; outbound: number }>()

  for (const m of safeMsgs) {
    const dayKey = m.created_at ? m.created_at.split('T')[0] : 'unknown'
    const entry = dateMap.get(dayKey) || { inbound: 0, outbound: 0 }

    if (m.sender_type === 'contact' || m.sender_type === 'customer') {
      entry.inbound++
    } else {
      entry.outbound++
    }
    dateMap.set(dayKey, entry)
  }

  const volumeOverTime = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, counts]) => ({
      date,
      inbound: counts.inbound,
      outbound: counts.outbound,
      total: counts.inbound + counts.outbound,
    }))

  // 3. Query timeline events for handoffs
  let handoffCount = 0
  try {
    const { count } = await supabase
      .from('contact_timeline_events')
      .select('*', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('event_type', 'handoff_requested')
      .gte('created_at', startDate)
      .lte('created_at', endDate)
    handoffCount = count || 0
  } catch {
    // Non-blocking
  }

  return {
    volumeOverTime,
    statusBreakdown,
    channelBreakdown,
    avgFirstResponseSeconds,
    avgResolutionMinutes,
    aiHandledCount,
    humanHandledCount,
    handoffCount,
  }
}
