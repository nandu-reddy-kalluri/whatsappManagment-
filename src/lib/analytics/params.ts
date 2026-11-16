// ============================================================
// WACRM Phase 12: Analytics Query Parameter Parser Helper
// ============================================================

import type { AnalyticsChannel, DateRangeFilter } from './types'

export function parseAnalyticsFilter(url: URL): DateRangeFilter {
  const now = new Date()
  const daysParam = url.searchParams.get('days')
  const startParam = url.searchParams.get('startDate')
  const endParam = url.searchParams.get('endDate')
  const channelParam = url.searchParams.get('channel') as AnalyticsChannel | null
  const agentId = url.searchParams.get('agentId') || undefined
  const timeZone = url.searchParams.get('tz') || 'UTC'

  let startDate: string
  let endDate: string

  if (startParam && endParam) {
    startDate = new Date(startParam).toISOString()
    endDate = new Date(endParam).toISOString()
  } else {
    const days = daysParam && Number(daysParam) > 0 ? Math.min(180, Number(daysParam)) : 30
    const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
    startDate = start.toISOString()
    endDate = now.toISOString()
  }

  return {
    startDate,
    endDate,
    timeZone,
    channel: channelParam || 'all',
    agentId,
  }
}

