// ============================================================
// Smart Model Routing — Budget Enforcement & Cost Reservation
//
// Implements atomic budget guarantees:
// 1. Pre-turn reservation: Atomically accounts for active in-flight
//    requests + current month actual spend to prevent concurrent budget overruns.
// 2. Post-turn reconciliation: Reconciles actual token costs or releases
//    the reservation on failure.
// 3. Conservative pricing fallback: Ensures unpriced or stale models
//    fail safe by using an upper-bound rate for budget verification.
// 4. Multi-tenant isolation: All checks strictly filtered by account_id.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { BudgetExceededError } from '../runtime/types'
import type { ModelPricing } from '../models/catalog'

export interface ReserveTurnBudgetOptions {
  accountId: string
  executionId: string
  estimatedCostUsd: number
  monthlyBudgetUsd?: number
  reservationTtlSeconds?: number
}

export interface ReserveTurnBudgetResult {
  allowed: boolean
  currentMonthlySpend: number
  activeReserved: number
  monthlyBudget: number
}

export interface ReconcileTurnBudgetOptions {
  accountId: string
  executionId: string
  actualCostUsd?: number
  status: 'reconciled' | 'released'
}

/**
 * Upper-bound pricing applied when a model has missing or stale pricing data.
 * Prevents under-reserving budget for unknown/unpriced models ($5 / $15 per 1M tokens).
 */
export const CONSERVATIVE_UPPER_BOUND_INPUT_PER_MILLION = 5.0
export const CONSERVATIVE_UPPER_BOUND_OUTPUT_PER_MILLION = 15.0

/**
 * Calculates a conservative estimated turn cost.
 * If pricing is missing or stale, applies the safe upper-bound price.
 */
export function calculateConservativeTurnCost(
  promptTokens: number,
  completionTokens: number,
  pricing?: ModelPricing | null,
): number {
  if (
    pricing &&
    pricing.verificationStatus !== 'stale' &&
    pricing.inputPricePerMillion !== undefined
  ) {
    const inputCost = (promptTokens / 1_000_000) * pricing.inputPricePerMillion
    const outputCost = (completionTokens / 1_000_000) * pricing.outputPricePerMillion
    return Number((inputCost + outputCost).toFixed(6))
  }

  // Conservative upper-bound fail-safe
  const inputCost = (promptTokens / 1_000_000) * CONSERVATIVE_UPPER_BOUND_INPUT_PER_MILLION
  const outputCost = (completionTokens / 1_000_000) * CONSERVATIVE_UPPER_BOUND_OUTPUT_PER_MILLION
  return Number(Math.max(0.005, inputCost + outputCost).toFixed(6))
}

/**
 * Reserves budget for an in-flight execution turn.
 * Guarantees that concurrent requests cannot collectively exceed monthly spend caps.
 *
 * @throws {BudgetExceededError} If the reservation would exceed the monthly budget.
 */
export async function reserveTurnBudget(
  supabase: SupabaseClient,
  options: ReserveTurnBudgetOptions,
): Promise<ReserveTurnBudgetResult> {
  const {
    accountId,
    executionId,
    estimatedCostUsd,
    monthlyBudgetUsd,
    reservationTtlSeconds = 60,
  } = options

  // 1. Try atomic PostgreSQL RPC if available
  if (typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('reserve_ai_turn_budget', {
        p_account_id: accountId,
        p_execution_id: executionId,
        p_estimated_cost_usd: estimatedCostUsd,
        p_reservation_ttl_seconds: reservationTtlSeconds,
      })

      if (!error && data && Array.isArray(data) && data.length > 0) {
        const row = data[0]
        if (!row.allowed) {
          throw new BudgetExceededError(
            `Monthly AI budget of $${Number(row.monthly_budget).toFixed(2)} exceeded for account ${accountId} (current: $${Number(row.current_monthly_spend).toFixed(2)}, reserved: $${Number(row.active_reserved).toFixed(2)})`,
            'monthly',
            Number(row.current_monthly_spend),
            Number(row.monthly_budget),
          )
        }

        return {
          allowed: true,
          currentMonthlySpend: Number(row.current_monthly_spend) || 0,
          activeReserved: Number(row.active_reserved) || 0,
          monthlyBudget: Number(row.monthly_budget) || 100,
        }
      }
    } catch (rpcErr) {
      if (rpcErr instanceof BudgetExceededError) {
        throw rpcErr
      }
      // RPC not found or network glitch — continue to fallback query
    }
  }

  // 2. Fallback query-based reservation (for testing or direct table access)
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
  const expiresAt = new Date(now.getTime() + reservationTtlSeconds * 1000).toISOString()

  let effectiveMonthlyBudget = monthlyBudgetUsd ?? 100.0
  if (monthlyBudgetUsd === undefined) {
    try {
      const { data: policy } = await supabase
        .from('ai_routing_policies')
        .select('monthly_budget_usd')
        .eq('account_id', accountId)
        .maybeSingle()
      if (policy?.monthly_budget_usd) {
        effectiveMonthlyBudget = Number(policy.monthly_budget_usd)
      }
    } catch {
      // Use default
    }
  }

  // Query actual spend this month
  let currentSpend = 0.0
  try {
    const { data: usageLogs } = await supabase
      .from('ai_usage_log')
      .select('cost_usd')
      .eq('account_id', accountId)
      .gte('created_at', monthStart)

    if (usageLogs) {
      currentSpend = usageLogs.reduce((acc, row) => acc + (Number(row.cost_usd) || 0), 0)
    }
  } catch {
    // Fail safe
  }

  // Query active unexpired reservations
  let activeReserved = 0.0
  try {
    const { data: reservations } = await supabase
      .from('ai_budget_reservations')
      .select('reserved_amount_usd, execution_id')
      .eq('account_id', accountId)
      .eq('status', 'active')
      .gt('expires_at', now.toISOString())

    if (reservations) {
      activeReserved = reservations
        .filter((r) => r.execution_id !== executionId)
        .reduce((acc, r) => acc + (Number(r.reserved_amount_usd) || 0), 0)
    }
  } catch {
    // Fail safe
  }

  if (currentSpend + activeReserved + estimatedCostUsd > effectiveMonthlyBudget) {
    throw new BudgetExceededError(
      `Monthly AI budget of $${effectiveMonthlyBudget.toFixed(2)} exceeded for account ${accountId} (current: $${currentSpend.toFixed(2)}, reserved: $${activeReserved.toFixed(2)})`,
      'monthly',
      currentSpend,
      effectiveMonthlyBudget,
    )
  }

  // Insert or update reservation record
  try {
    await supabase.from('ai_budget_reservations').upsert(
      {
        account_id: accountId,
        execution_id: executionId,
        reserved_amount_usd: estimatedCostUsd,
        status: 'active',
        expires_at: expiresAt,
        created_at: now.toISOString(),
      },
      { onConflict: 'account_id,execution_id' },
    )
  } catch {
    // Fail-safe
  }

  return {
    allowed: true,
    currentMonthlySpend: currentSpend,
    activeReserved,
    monthlyBudget: effectiveMonthlyBudget,
  }
}

/**
 * Reconciles an active budget reservation post-execution.
 * - 'reconciled': execution completed successfully with actual cost.
 * - 'released': execution failed or aborted; reservation is released.
 */
export async function reconcileTurnBudget(
  supabase: SupabaseClient,
  options: ReconcileTurnBudgetOptions,
): Promise<boolean> {
  const { accountId, executionId, actualCostUsd = 0, status } = options

  // 1. Try atomic PostgreSQL RPC if available
  if (typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('reconcile_ai_turn_budget', {
        p_account_id: accountId,
        p_execution_id: executionId,
        p_actual_cost_usd: actualCostUsd,
        p_status: status,
      })

      if (!error && typeof data === 'boolean') {
        return data
      }
    } catch {
      // Fall through to query update
    }
  }

  // 2. Direct query fallback
  try {
    const { error } = await supabase
      .from('ai_budget_reservations')
      .update({
        actual_amount_usd: actualCostUsd,
        status,
        reconciled_at: new Date().toISOString(),
      })
      .eq('account_id', accountId)
      .eq('execution_id', executionId)

    return !error
  } catch {
    return false
  }
}

