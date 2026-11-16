import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { routeModelSelection } from '@/lib/ai/routing/router'
import type { RoutingStrategy, RoutingCapabilitiesRequired } from '@/lib/ai/routing/types'

/**
 * POST /api/ai/routing/simulate
 *
 * Simulates the Smart Model Router for a given prompt without invoking external LLMs.
 * Returns task classification, candidate evaluations, scores, and fallback chain.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const body = await request.json().catch(() => ({}))

    const {
      prompt = '',
      strategyOverride,
      requiredCapabilities,
      budgetLimitUsd,
    } = body

    const decision = await routeModelSelection(supabase, {
      accountId,
      incomingMessage: String(prompt),
      strategyOverride: strategyOverride as RoutingStrategy | undefined,
      requiredCapabilities: requiredCapabilities as RoutingCapabilitiesRequired | undefined,
      budgetLimitUsd: typeof budgetLimitUsd === 'number' ? budgetLimitUsd : undefined,
    })

    return NextResponse.json({ decision })
  } catch (error) {
    return toErrorResponse(error)
  }
}

