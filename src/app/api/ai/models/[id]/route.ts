import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  getCatalogModel,
  normalizePricingRow,
  type ModelPricing,
} from '@/lib/ai/models/catalog'

/**
 * GET /api/ai/models/[id]
 *
 * Authenticated endpoint (viewer+) returning detailed metadata, capability flags,
 * context limits, active pricing provenance, and historical pricing records
 * for a specific model ID.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-models-get-one:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    // Check if the provider for this model is connected by the caller
    const model = await getCatalogModel(supabase, id)
    if (!model) {
      return NextResponse.json({ error: 'Model not found' }, { status: 404 })
    }

    const { data: providerConnection } = await supabase
      .from('ai_providers')
      .select('id, is_enabled')
      .eq('account_id', accountId)
      .eq('provider_key', model.providerKey)
      .eq('is_enabled', true)
      .maybeSingle()

    model.isConnected = Boolean(providerConnection)

    // Retrieve full pricing history for provenance and auditing
    const { data: historyRows, error: hErr } = await supabase
      .from('model_pricing')
      .select('*')
      .eq('model_id', id)
      .order('effective_date', { ascending: false })

    if (hErr) {
      console.warn('[ai/models/[id] GET] fetch pricing history warning:', hErr)
    }

    const pricingHistory: ModelPricing[] = (historyRows || []).map((r) =>
      normalizePricingRow(r as Record<string, unknown>),
    )

    return NextResponse.json({
      model,
      pricingHistory,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
