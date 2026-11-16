// ============================================================
// WACRM Phase 12: Budget Threshold Alerts (ANLY-04)
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { BudgetAlertItem } from './types'

export const ALERT_THRESHOLDS = [50, 80, 90, 100] as const

/**
 * Checks the account's monthly AI spend against configured policy budgets
 * and triggers alerts when threshold boundaries (50%, 80%, 90%, 100%) are crossed.
 */
export async function checkAndCreateBudgetAlerts(
  supabase: SupabaseClient,
  accountId: string,
): Promise<BudgetAlertItem[]> {
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()

  // 1. Fetch monthly budget cap from routing policy
  let monthlyBudgetUsd = 100.0
  try {
    const { data: policy } = await supabase
      .from('ai_routing_policies')
      .select('monthly_budget_usd')
      .eq('account_id', accountId)
      .maybeSingle()

    if (policy?.monthly_budget_usd) {
      monthlyBudgetUsd = Number(policy.monthly_budget_usd)
    }
  } catch {
    // Default $100
  }

  // 2. Compute current month actual spend
  let currentSpendUsd = 0.0
  try {
    const { data: logs } = await supabase
      .from('ai_usage_log')
      .select('cost_usd')
      .eq('account_id', accountId)
      .gte('created_at', monthStart)

    if (logs) {
      currentSpendUsd = logs.reduce((sum, r) => sum + (Number(r.cost_usd) || 0), 0)
    }
  } catch {
    // Non-blocking
  }

  const spendPercent = (currentSpendUsd / monthlyBudgetUsd) * 100
  const newlyCreatedAlerts: BudgetAlertItem[] = []

  // 3. Check each threshold
  for (const threshold of ALERT_THRESHOLDS) {
    if (spendPercent >= threshold) {
      // Check if alert already triggered for this threshold this month
      try {
        const { data: existing } = await supabase
          .from('analytics_budget_alerts')
          .select('id')
          .eq('account_id', accountId)
          .eq('threshold_percent', threshold)
          .gte('triggered_at', monthStart)
          .maybeSingle()

        if (!existing) {
          // Insert alert
          const { data: created, error } = await supabase
            .from('analytics_budget_alerts')
            .insert({
              account_id: accountId,
              threshold_percent: threshold,
              current_spend_usd: Number(currentSpendUsd.toFixed(4)),
              budget_limit_usd: Number(monthlyBudgetUsd.toFixed(4)),
              status: 'active',
            })
            .select('*')
            .maybeSingle()

          if (!error && created) {
            newlyCreatedAlerts.push({
              id: created.id,
              thresholdPercent: created.threshold_percent,
              currentSpendUsd: Number(created.current_spend_usd),
              budgetLimitUsd: Number(created.budget_limit_usd),
              status: created.status,
              triggeredAt: created.triggered_at,
              acknowledgedAt: created.acknowledged_at,
              acknowledgedByName: null,
            })
          }
        }
      } catch {
        // Non-blocking
      }
    }
  }

  return newlyCreatedAlerts
}

/**
 * Returns active and historical budget threshold alerts for an account.
 */
export async function getBudgetAlerts(
  supabase: SupabaseClient,
  accountId: string,
): Promise<BudgetAlertItem[]> {
  try {
    const { data: alerts, error } = await supabase
      .from('analytics_budget_alerts')
      .select('id, threshold_percent, current_spend_usd, budget_limit_usd, status, triggered_at, acknowledged_at')
      .eq('account_id', accountId)
      .order('triggered_at', { ascending: false })
      .limit(20)

    if (error || !alerts) {
      return []
    }

    return alerts.map((a) => ({
      id: a.id,
      thresholdPercent: Number(a.threshold_percent),
      currentSpendUsd: Number(a.current_spend_usd),
      budgetLimitUsd: Number(a.budget_limit_usd),
      status: a.status as 'active' | 'acknowledged' | 'dismissed',
      triggeredAt: a.triggered_at,
      acknowledgedAt: a.acknowledged_at,
      acknowledgedByName: null,
    }))
  } catch {
    return []
  }
}

/**
 * Acknowledges or dismisses a budget alert.
 */
export async function acknowledgeBudgetAlert(
  supabase: SupabaseClient,
  accountId: string,
  alertId: string,
  userId: string,
): Promise<boolean> {
  try {
    const query = supabase
      .from('analytics_budget_alerts')
      .update({
        status: 'acknowledged',
        acknowledged_at: new Date().toISOString(),
        acknowledged_by: userId,
      })
      .eq('account_id', accountId)
      .eq('id', alertId)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let res: { data?: any; error: any }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (typeof (query as any).select === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      res = await (query as any).select('id')
    } else {
      res = await query
    }

    if (res.error) {
      return false
    }

    // Verify at least one row was updated if data returned
    if (res.data != null && Array.isArray(res.data) && res.data.length === 0) {
      return false
    }

    return true
  } catch {
    return false
  }
}

