// ============================================================
// WACRM Phase 12: Centralized Analytics Event Ingestion
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AnalyticsChannel } from './types'

export interface RecordAnalyticsEventOptions {
  accountId: string
  eventCategory: 'conversation' | 'message' | 'ai_request' | 'workflow' | 'channel' | 'agent' | 'system'
  eventType: string
  entityId?: string
  idempotencyKey?: string
  channel?: AnalyticsChannel
  actorType?: 'customer' | 'agent' | 'bot' | 'system'
  actorId?: string
  durationMs?: number
  costUsd?: number
  tokenCount?: number
  metadata?: Record<string, unknown>
}

/**
 * Records an analytics event asynchronously.
 * Never throws or blocks calling message processing / AI execution pipelines.
 * Idempotent when idempotencyKey is supplied.
 */
export async function recordAnalyticsEvent(
  supabase: SupabaseClient,
  options: RecordAnalyticsEventOptions,
): Promise<string | null> {
  const {
    accountId,
    eventCategory,
    eventType,
    entityId,
    idempotencyKey,
    channel,
    actorType,
    actorId,
    durationMs = 0,
    costUsd = 0,
    tokenCount = 0,
    metadata = {},
  } = options

  try {
    // 1. Try atomic PostgreSQL RPC if present
    if (typeof supabase.rpc === 'function') {
      try {
        const { data, error } = await supabase.rpc('record_analytics_event', {
          p_account_id: accountId,
          p_event_category: eventCategory,
          p_event_type: eventType,
          p_entity_id: entityId ?? null,
          p_channel: channel ?? null,
          p_actor_type: actorType ?? null,
          p_actor_id: actorId ?? null,
          p_duration_ms: Math.round(durationMs),
          p_cost_usd: costUsd,
          p_token_count: tokenCount,
          p_metadata: metadata,
          p_idempotency_key: idempotencyKey ?? null,
        })

        if (!error && data) {
          return String(data)
        }
      } catch {
        // Fallback to table insert
      }
    }

    // 2. Direct table insert fallback with idempotency check
    if (idempotencyKey) {
      try {
        const { data: existing } = await supabase
          .from('analytics_events')
          .select('id')
          .eq('account_id', accountId)
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle()

        if (existing?.id) {
          return String(existing.id)
        }
      } catch {
        // Continue to insert
      }
    }

    const { data: inserted, error: insertErr } = await supabase
      .from('analytics_events')
      .insert({
        account_id: accountId,
        event_category: eventCategory,
        event_type: eventType,
        entity_id: entityId ?? null,
        idempotency_key: idempotencyKey ?? null,
        channel: channel ?? null,
        actor_type: actorType ?? null,
        actor_id: actorId ?? null,
        duration_ms: Math.round(durationMs),
        cost_usd: costUsd,
        token_count: tokenCount,
        metadata,
      })
      .select('id')
      .maybeSingle()

    if (insertErr) {
      console.warn('[analytics/events] Failed to insert event:', insertErr.message)
      return null
    }

    return inserted?.id ? String(inserted.id) : null
  } catch (err) {
    console.warn('[analytics/events] Unexpected error recording analytics event:', err)
    return null
  }
}
