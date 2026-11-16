import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { getAccountRoutingPolicy } from '@/lib/ai/routing/router'
import type { RoutingStrategy } from '@/lib/ai/routing/types'

const VALID_STRATEGIES: readonly RoutingStrategy[] = [
  'lowest_cost',
  'fastest_response',
  'quality_preferred',
  'balanced',
  'task_specific',
]

/**
 * GET /api/ai/routing
 *
 * Reads the account's active Smart Model Routing configuration.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const policy = await getAccountRoutingPolicy(supabase, accountId)

    return NextResponse.json({ policy })
  } catch (error) {
    return toErrorResponse(error)
  }
}

/**
 * POST /api/ai/routing
 *
 * Updates or creates the tenant's Smart Model Routing configuration.
 * Requires admin role.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')

    const body = await request.json().catch(() => ({}))
    const {
      defaultStrategy = 'balanced',
      budgetLimitUsdPerTurn = 0.10,
      monthlyBudgetUsd = 100.0,
      fallbackEnabled = true,
      allowedModels = null,
      disabledModels = null,
      preferredProviders = null,
    } = body

    if (!VALID_STRATEGIES.includes(defaultStrategy)) {
      return NextResponse.json(
        { error: `Invalid routing strategy: "${defaultStrategy}"` },
        { status: 400 },
      )
    }

    const perTurnBudget = Number(budgetLimitUsdPerTurn)
    if (isNaN(perTurnBudget) || perTurnBudget <= 0) {
      return NextResponse.json(
        { error: 'budgetLimitUsdPerTurn must be a positive number' },
        { status: 400 },
      )
    }

    const monthlyBudget = Number(monthlyBudgetUsd)
    if (isNaN(monthlyBudget) || monthlyBudget <= 0) {
      return NextResponse.json(
        { error: 'monthlyBudgetUsd must be a positive number' },
        { status: 400 },
      )
    }

    const row = {
      account_id: accountId,
      default_strategy: defaultStrategy,
      budget_limit_usd_per_turn: perTurnBudget,
      monthly_budget_usd: monthlyBudget,
      fallback_enabled: Boolean(fallbackEnabled),
      allowed_models: Array.isArray(allowedModels) ? allowedModels : null,
      disabled_models: Array.isArray(disabledModels) ? disabledModels : null,
      preferred_providers: Array.isArray(preferredProviders)
        ? preferredProviders
        : null,
      updated_at: new Date().toISOString(),
    }

    const { data, error } = await supabase
      .from('ai_routing_policies')
      .upsert(row, { onConflict: 'account_id' })
      .select('*')
      .single()

    if (error) {
      return NextResponse.json(
        { error: `Failed to save routing policy: ${error.message}` },
        { status: 500 },
      )
    }

    return NextResponse.json({
      policy: {
        id: data.id,
        accountId: data.account_id,
        defaultStrategy: data.default_strategy,
        budgetLimitUsdPerTurn: Number(data.budget_limit_usd_per_turn),
        monthlyBudgetUsd: Number(data.monthly_budget_usd),
        fallbackEnabled: data.fallback_enabled,
        allowedModels: data.allowed_models,
        disabledModels: data.disabled_models,
        preferredProviders: data.preferred_providers,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      },
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}
