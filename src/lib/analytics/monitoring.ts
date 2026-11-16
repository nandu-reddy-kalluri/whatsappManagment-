// ============================================================
// WACRM Phase 12: Operational System Health & Diagnostics
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { HealthState, SystemHealthReport } from './types'

export async function getSystemMonitoringReport(
  supabase: SupabaseClient,
  accountId: string,
): Promise<SystemHealthReport> {
  const timestamp = new Date().toISOString()
  let overallStatus: HealthState = 'healthy'

  // 1. Probe Database
  const dbStart = Date.now()
  let dbStatus: HealthState = 'healthy'
  let dbLatency = 0
  let dbError: string | undefined

  try {
    const { error } = await supabase.from('accounts').select('id').eq('id', accountId).limit(1)
    dbLatency = Date.now() - dbStart
    if (error) {
      dbStatus = 'unavailable'
      dbError = error.message
      overallStatus = 'degraded'
    } else if (dbLatency > 1500) {
      dbStatus = 'degraded'
      if (overallStatus === 'healthy') overallStatus = 'degraded'
    }
  } catch (err) {
    dbStatus = 'unavailable'
    dbLatency = Date.now() - dbStart
    dbError = err instanceof Error ? err.message : 'Database connection error'
    overallStatus = 'unavailable'
  }

  // 2. Probe WhatsApp Cloud API
  let waStatus: HealthState = 'unknown'
  let waPhone: string | null = null
  let waQuality: string | undefined
  let waError: string | undefined

  try {
    const { data: waConfig } = await supabase
      .from('whatsapp_config')
      .select('phone_number_id, status, phone_number')
      .eq('account_id', accountId)
      .maybeSingle()

    if (waConfig) {
      if (waConfig.phone_number_id) {
        waStatus = waConfig.status === 'connected' ? 'healthy' : 'degraded'
        waPhone = waConfig.phone_number || null
      } else {
        waStatus = 'unknown'
      }
    } else {
      waStatus = 'unknown'
    }
  } catch (err) {
    waStatus = 'unavailable'
    waError = err instanceof Error ? err.message : 'Failed to query WhatsApp status'
  }

  // 3. Probe Telegram
  let tgStatus: HealthState = 'unknown'
  let tgConfigured = false
  let tgError: string | undefined

  try {
    const { data: tgConfig } = await supabase
      .from('telegram_config')
      .select('bot_username, is_active')
      .eq('account_id', accountId)
      .maybeSingle()

    if (tgConfig) {
      tgConfigured = Boolean(tgConfig.bot_username)
      tgStatus = tgConfig.is_active ? 'healthy' : 'degraded'
    } else {
      tgStatus = 'unknown'
    }
  } catch (err) {
    tgStatus = 'unavailable'
    tgError = err instanceof Error ? err.message : 'Failed to query Telegram status'
  }

  // 4. Probe Baileys Experimental Worker
  let bailStatus: HealthState = 'unknown'
  let bailSessionActive = false
  let bailError: string | undefined

  try {
    const { data: bSession } = await supabase
      .from('baileys_sessions')
      .select('status, phone_number')
      .eq('account_id', accountId)
      .maybeSingle()

    if (bSession) {
      bailSessionActive = bSession.status === 'connected'
      bailStatus = bSession.status === 'connected' ? 'healthy' : (bSession.status === 'connecting' ? 'degraded' : 'unknown')
    } else {
      bailStatus = 'unknown'
    }
  } catch (err) {
    bailStatus = 'unavailable'
    bailError = err instanceof Error ? err.message : 'Failed to query Baileys status'
  }

  // 5. Probe AI Provider Health
  const aiProviders: SystemHealthReport['subsystems']['aiProviders'] = []

  try {
    const { data: provHealth } = await supabase
      .from('ai_provider_health')
      .select('provider_key, status, avg_latency_ms, circuit_open_until')
      .eq('account_id', accountId)

    if (provHealth && provHealth.length > 0) {
      const now = Date.now()
      for (const p of provHealth) {
        const circuitUntil = p.circuit_open_until ? new Date(p.circuit_open_until).getTime() : 0
        const isCircuitOpen = p.status === 'unhealthy' && circuitUntil > now

        if (isCircuitOpen && overallStatus === 'healthy') {
          overallStatus = 'degraded'
        }

        aiProviders.push({
          providerKey: p.provider_key,
          status: p.status as 'healthy' | 'degraded' | 'unhealthy',
          avgLatencyMs: Number(p.avg_latency_ms) || 0,
          circuitOpen: isCircuitOpen,
        })
      }
    }
  } catch {
    // Non-blocking
  }

  // 6. Probe Workflow Scheduler Health
  let wfSchedulerStatus: HealthState = 'healthy'
  let pendingWaitingRuns = 0
  let wfError: string | undefined

  try {
    const nowIso = new Date().toISOString()
    const { count, error } = await supabase
      .from('flow_runs')
      .select('*', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('status', 'waiting')
      .lte('wake_at', nowIso)

    if (error) {
      wfSchedulerStatus = 'unknown'
      wfError = error.message
    } else {
      pendingWaitingRuns = count || 0
      if (pendingWaitingRuns > 50) {
        wfSchedulerStatus = 'degraded'
        if (overallStatus === 'healthy') overallStatus = 'degraded'
      }
    }
  } catch (err) {
    wfSchedulerStatus = 'unavailable'
    wfError = err instanceof Error ? err.message : 'Failed to check scheduler status'
  }

  // 7. Recent Operational Errors
  const recentErrors: Array<{ timestamp: string; module: string; message: string }> = []
  try {
    const { data: errorEvents } = await supabase
      .from('analytics_events')
      .select('created_at, event_category, metadata')
      .eq('account_id', accountId)
      .eq('event_type', 'error')
      .order('created_at', { ascending: false })
      .limit(5)

    if (errorEvents) {
      for (const e of errorEvents) {
        recentErrors.push({
          timestamp: e.created_at,
          module: e.event_category,
          message: (e.metadata as Record<string, string>)?.message || 'Operational error logged',
        })
      }
    }
  } catch {
    // Non-blocking
  }

  return {
    status: overallStatus,
    timestamp,
    subsystems: {
      database: {
        status: dbStatus,
        latencyMs: dbLatency,
        error: dbError,
      },
      whatsapp: {
        status: waStatus,
        phone: waPhone,
        quality: waQuality,
        error: waError,
      },
      telegram: {
        status: tgStatus,
        botConfigured: tgConfigured,
        error: tgError,
      },
      baileys: {
        status: bailStatus,
        sessionActive: bailSessionActive,
        error: bailError,
      },
      aiProviders,
      workflowScheduler: {
        status: wfSchedulerStatus,
        pendingWaitingRuns,
        error: wfError,
      },
      recentErrors,
    },
  }
}

