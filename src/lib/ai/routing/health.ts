// ============================================================
// Smart Model Routing — Provider Reliability & Circuit Breaker
//
// Implements autonomous provider health tracking (ROUT-02):
// 1. Distributed Circuit Breaker: Tripped on 3 consecutive 429 rate-limits or 5xx outages.
// 2. Cooldown Window: 60-second backoff before canary probe is allowed.
// 3. Single-Canary Probe Lease: Prevents thundering herds when circuit cooldown expires.
// 4. Latency Exponential Moving Average (EMA) benchmarking.
// 5. Fail-Safe Write-Through: Database persistence failures never block user message delivery.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProviderKey } from '../types'
import type { ProviderHealthRecord } from './types'

export const FAILURE_THRESHOLD_FOR_CIRCUIT_TRIP = 3
export const CIRCUIT_COOLDOWN_MS = 60_000 // 60 seconds
export const CANARY_LEASE_SECONDS = 15 // 15 seconds single-canary probe lease

// In-memory circuit cache with bounded staleness (5 seconds)
const healthCache = new Map<string, { record: ProviderHealthRecord; cachedAt: number }>()
export const CACHE_TTL_MS = 5_000 // 5 seconds bounded cache staleness

function getCacheKey(accountId: string, providerKey: AiProviderKey): string {
  return `${accountId}:${providerKey}`
}

/**
 * Attempts to claim a single-canary recovery probe lease for an unhealthy provider
 * whose cooldown window has expired.
 * Prevents multiple concurrent requests from hammering an upstream recovering service.
 */
export async function claimCanaryProbeLease(
  supabase: SupabaseClient,
  accountId: string,
  providerKey: AiProviderKey,
  leaseSeconds = CANARY_LEASE_SECONDS,
): Promise<boolean> {
  if (typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('claim_canary_probe_lease', {
        p_account_id: accountId,
        p_provider_key: providerKey,
        p_lease_seconds: leaseSeconds,
      })
      if (!error && typeof data === 'boolean') {
        return data
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback: If no RPC exists, fail-open to allow canary probe
  return true
}

/**
 * Returns the set of providers considered healthy (or half-open for canary probes)
 * for a specific account.
 */
export async function getHealthyProviders(
  supabase: SupabaseClient,
  accountId: string,
): Promise<Set<AiProviderKey>> {
  const healthy = new Set<AiProviderKey>([
    'openai',
    'anthropic',
    'google_gemini',
    'deepseek',
    'mistral',
    'groq',
    'together',
    'ollama',
  ])

  try {
    const { data, error } = await supabase
      .from('ai_provider_health')
      .select('*')
      .eq('account_id', accountId)

    if (error || !data) {
      return healthy // Fail-open: default to all providers eligible
    }

    const now = Date.now()

    for (const row of data) {
      const pKey = row.provider_key as AiProviderKey
      const circuitUntil = row.circuit_open_until ? new Date(row.circuit_open_until).getTime() : 0

      // If circuit is actively open (unhealthy and cooldown has not elapsed)
      if (row.status === 'unhealthy') {
        if (circuitUntil > now) {
          healthy.delete(pKey)
        } else {
          // Cooldown elapsed: attempt single-canary probe claim to prevent thundering herd
          const wonCanaryLease = await claimCanaryProbeLease(supabase, accountId, pKey)
          if (!wonCanaryLease) {
            // Another worker is actively running the canary probe; exclude for this request
            healthy.delete(pKey)
          }
        }
      }
    }

    return healthy
  } catch (err) {
    console.warn('[health] Failed to query ai_provider_health, failing open:', err)
    return healthy
  }
}

/**
 * Records a successful provider invocation, resetting consecutive failures and
 * updating exponential moving average latency.
 */
export async function recordProviderSuccess(
  supabase: SupabaseClient,
  accountId: string,
  providerKey: AiProviderKey,
  latencyMs: number,
): Promise<void> {
  const nowIso = new Date().toISOString()
  const cacheKey = getCacheKey(accountId, providerKey)

  // Update in-memory cache immediately
  const cached = healthCache.get(cacheKey)
  const currentAvg = cached?.record.avgLatencyMs || latencyMs
  const updatedAvg = Math.round(currentAvg === 0 ? latencyMs : currentAvg * 0.7 + latencyMs * 0.3)

  const updatedRecord: ProviderHealthRecord = {
    providerKey,
    status: 'healthy',
    consecutiveFailures: 0,
    totalFailures: cached?.record.totalFailures || 0,
    totalSuccesses: (cached?.record.totalSuccesses || 0) + 1,
    lastFailureReason: null,
    lastFailureAt: cached?.record.lastFailureAt || null,
    lastSuccessAt: nowIso,
    circuitOpenUntil: null,
    avgLatencyMs: updatedAvg,
  }
  healthCache.set(cacheKey, { record: updatedRecord, cachedAt: Date.now() })

  // 1. Try atomic PostgreSQL RPC for distributed consistency
  if (typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('record_ai_provider_success_atomic', {
        p_account_id: accountId,
        p_provider_key: providerKey,
        p_latency_ms: Math.round(latencyMs),
      })
      if (!error && data) {
        return // Atomic update succeeded
      }
    } catch {
      // Fall through to query update
    }
  }

  // 2. Direct query fallback
  try {
    const { data: existing } = await supabase
      .from('ai_provider_health')
      .select('id, total_successes, avg_latency_ms')
      .eq('account_id', accountId)
      .eq('provider_key', providerKey)
      .maybeSingle()

    if (existing) {
      const dbAvg = existing.avg_latency_ms || latencyMs
      const newDbAvg = Math.round(dbAvg === 0 ? latencyMs : dbAvg * 0.7 + latencyMs * 0.3)

      await supabase
        .from('ai_provider_health')
        .update({
          status: 'healthy',
          consecutive_failures: 0,
          total_successes: (existing.total_successes || 0) + 1,
          last_success_at: nowIso,
          circuit_open_until: null,
          avg_latency_ms: newDbAvg,
          updated_at: nowIso,
        })
        .eq('id', existing.id)
    } else {
      await supabase.from('ai_provider_health').insert({
        account_id: accountId,
        provider_key: providerKey,
        status: 'healthy',
        consecutive_failures: 0,
        total_successes: 1,
        total_failures: 0,
        last_success_at: nowIso,
        avg_latency_ms: Math.round(latencyMs),
      })
    }
  } catch (err) {
    console.warn(`[health] Failed to persist provider success for ${providerKey}:`, err)
  }
}

/**
 * Records a provider failure (rate limit 429 or outage 5xx/timeout).
 * Automatically trips the circuit breaker if consecutive failures reach threshold.
 */
export async function recordProviderFailure(
  supabase: SupabaseClient,
  accountId: string,
  providerKey: AiProviderKey,
  reason: string,
  latencyMs = 0,
): Promise<{ circuitTripped: boolean }> {
  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  const cacheKey = getCacheKey(accountId, providerKey)

  // Fetch or initialize current record in-memory
  let consecutiveFailures = 1
  let totalFailures = 1
  let currentAvg = latencyMs

  const cached = healthCache.get(cacheKey)
  if (cached) {
    consecutiveFailures = cached.record.consecutiveFailures + 1
    totalFailures = cached.record.totalFailures + 1
    currentAvg = cached.record.avgLatencyMs
  }

  const shouldTripCircuit = consecutiveFailures >= FAILURE_THRESHOLD_FOR_CIRCUIT_TRIP
  const circuitOpenUntilIso = shouldTripCircuit ? new Date(now + CIRCUIT_COOLDOWN_MS).toISOString() : null
  const status = shouldTripCircuit ? 'unhealthy' : 'degraded'

  const updatedRecord: ProviderHealthRecord = {
    providerKey,
    status,
    consecutiveFailures,
    totalFailures,
    totalSuccesses: cached?.record.totalSuccesses || 0,
    lastFailureReason: reason,
    lastFailureAt: nowIso,
    lastSuccessAt: cached?.record.lastSuccessAt || null,
    circuitOpenUntil: circuitOpenUntilIso,
    avgLatencyMs: currentAvg,
  }
  healthCache.set(cacheKey, { record: updatedRecord, cachedAt: now })

  // 1. Try atomic PostgreSQL RPC for distributed multi-instance consistency
  if (typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('record_ai_provider_failure_atomic', {
        p_account_id: accountId,
        p_provider_key: providerKey,
        p_reason: reason,
        p_latency_ms: Math.round(latencyMs),
        p_failure_threshold: FAILURE_THRESHOLD_FOR_CIRCUIT_TRIP,
        p_cooldown_seconds: Math.round(CIRCUIT_COOLDOWN_MS / 1000),
      })

      if (!error && data && Array.isArray(data) && data.length > 0) {
        const row = data[0]
        const isTripped = Boolean(row.circuit_tripped)
        const rowConsecutive = Number(row.consecutive_failures)
        const rowStatus = row.status || (isTripped ? 'unhealthy' : 'degraded')
        const rowOpenUntil = row.circuit_open_until ? new Date(row.circuit_open_until).toISOString() : null

        updatedRecord.consecutiveFailures = rowConsecutive
        updatedRecord.status = rowStatus
        updatedRecord.circuitOpenUntil = rowOpenUntil
        healthCache.set(cacheKey, { record: updatedRecord, cachedAt: now })

        return { circuitTripped: isTripped }
      }
    } catch {
      // Fall through to query update
    }
  }

  // 2. Direct query fallback
  let isTripped = shouldTripCircuit
  try {
    const { data: existing } = await supabase
      .from('ai_provider_health')
      .select('id, consecutive_failures, total_failures')
      .eq('account_id', accountId)
      .eq('provider_key', providerKey)
      .maybeSingle()

    if (existing) {
      const nextFailures = (existing.consecutive_failures || 0) + 1
      isTripped = nextFailures >= FAILURE_THRESHOLD_FOR_CIRCUIT_TRIP
      const effectiveStatus = isTripped ? 'unhealthy' : 'degraded'
      const openUntil = isTripped ? new Date(now + CIRCUIT_COOLDOWN_MS).toISOString() : null

      await supabase
        .from('ai_provider_health')
        .update({
          status: effectiveStatus,
          consecutive_failures: nextFailures,
          total_failures: (existing.total_failures || 0) + 1,
          last_failure_reason: reason,
          last_failure_at: nowIso,
          circuit_open_until: openUntil,
          updated_at: nowIso,
        })
        .eq('id', existing.id)

      updatedRecord.consecutiveFailures = nextFailures
      updatedRecord.status = effectiveStatus
      updatedRecord.circuitOpenUntil = openUntil
      healthCache.set(cacheKey, { record: updatedRecord, cachedAt: now })
    } else {
      await supabase.from('ai_provider_health').upsert(
        {
          account_id: accountId,
          provider_key: providerKey,
          status,
          consecutive_failures: 1,
          total_failures: 1,
          total_successes: 0,
          last_failure_reason: reason,
          last_failure_at: nowIso,
          circuit_open_until: circuitOpenUntilIso,
          updated_at: nowIso,
        },
        { onConflict: 'account_id,provider_key' },
      )
    }
  } catch (err) {
    console.warn(`[health] Failed to persist provider failure for ${providerKey}:`, err)
  }

  return { circuitTripped: isTripped }
}

/**
 * Resets the in-memory health cache for testing.
 */
export function clearHealthCacheForTesting(): void {
  healthCache.clear()
}
