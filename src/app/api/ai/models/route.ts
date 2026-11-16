import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  listCatalogModels,
  type ModelFilterOptions,
  type ModelCategory,
} from '@/lib/ai/models/catalog'
import type { AiProviderKey } from '@/lib/ai/types'

/**
 * GET /api/ai/models
 *
 * Authenticated endpoint (viewer+) returning the AI model catalog.
 * Supports searching by text, filtering by provider, category, capabilities,
 * sorting by name/context/price, and filtering strictly to models supported
 * by the caller's connected providers.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-models-get:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const url = new URL(request.url)
    const search = url.searchParams.get('search') || undefined
    const provider = (url.searchParams.get('provider') as AiProviderKey | 'all') || undefined
    const category = (url.searchParams.get('category') as ModelCategory | 'all') || undefined
    const sortBy =
      (url.searchParams.get('sort') as ModelFilterOptions['sortBy']) || 'name'

    const toolsParam = url.searchParams.get('tools')
    const visionParam = url.searchParams.get('vision')
    const streamingParam = url.searchParams.get('streaming')
    const structuredParam = url.searchParams.get('structured')
    const onlyConnectedParam = url.searchParams.get('onlyConnected')
    const allMarketModelsParam = url.searchParams.get('allMarketModels')

    const filterOptions: ModelFilterOptions = {
      search,
      provider,
      category,
      sortBy,
      supportsTools: toolsParam === 'true' ? true : undefined,
      supportsVision: visionParam === 'true' ? true : undefined,
      supportsStreaming: streamingParam === 'true' ? true : undefined,
      supportsStructuredOutput: structuredParam === 'true' ? true : undefined,
      onlyConnected: onlyConnectedParam === 'true',
      mergeMarketDefaults: allMarketModelsParam === 'true',
    }

    // Retrieve active enabled provider keys for caller's account
    const { data: connectedProviders, error: pErr } = await supabase
      .from('ai_providers')
      .select('provider_key')
      .eq('account_id', accountId)
      .eq('is_enabled', true)

    if (pErr) {
      console.warn('[ai/models GET] fetch connected providers warning:', pErr)
    }

    const connectedKeys = new Set<string>(
      (connectedProviders || []).map((p: { provider_key: string }) => p.provider_key),
    )

    const models = await listCatalogModels(supabase, filterOptions, connectedKeys)

    return NextResponse.json({
      models,
      total: models.length,
      connectedProvidersCount: connectedKeys.size,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
