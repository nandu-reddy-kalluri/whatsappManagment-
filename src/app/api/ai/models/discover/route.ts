import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { discoverProviderModels } from '@/lib/ai/models/discovery'
import type { DiscoveredModelSummary } from '@/lib/ai/models/catalog'
import type { AiProviderKey } from '@/lib/ai/types'
import { AI_PROVIDER_MODEL_PRESETS } from '@/lib/ai/defaults'
import type { SupabaseClient } from '@supabase/supabase-js'

async function resolveStoredKeyForProvider(
  supabase: SupabaseClient,
  accountId: string,
  providerKey: AiProviderKey,
): Promise<{ apiKey?: string; baseUrl?: string; connected: boolean }> {
  if (providerKey === 'ollama') {
    return { connected: true }
  }

  // 1. Check ai_providers + ai_provider_credentials
  const { data: providerRecord } = await supabase
    .from('ai_providers')
    .select('id, base_url, is_enabled')
    .eq('account_id', accountId)
    .eq('provider_key', providerKey)
    .maybeSingle()

  if (providerRecord?.id) {
    const { data: cred } = await supabase
      .from('ai_provider_credentials')
      .select('encrypted_api_key, status')
      .eq('provider_id', providerRecord.id)
      .eq('account_id', accountId)
      .eq('status', 'active')
      .maybeSingle()

    if (cred?.encrypted_api_key) {
      try {
        const apiKey = decrypt(cred.encrypted_api_key)
        return { apiKey, baseUrl: providerRecord.base_url || undefined, connected: true }
      } catch {
        // Corrupted ciphertext
      }
    }
  }

  // 2. Check ai_configs
  const { data: aiConfig } = await supabase
    .from('ai_configs')
    .select('api_key, base_url')
    .eq('account_id', accountId)
    .eq('provider', providerKey)
    .maybeSingle()

  if (aiConfig?.api_key) {
    try {
      const apiKey = decrypt(aiConfig.api_key)
      return { apiKey, baseUrl: aiConfig.base_url || undefined, connected: true }
    } catch {
      // Corrupted
    }
  }

  return { connected: false }
}

/**
 * GET /api/ai/models/discover?provider=<key> (admin+)
 *
 * Discovers models for a single provider. If credentials exist in the account,
 * performs live API query. Otherwise returns curated presets.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-models-discover:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { searchParams } = new URL(request.url)
    const providerParam = (searchParams.get('provider') || 'openai') as AiProviderKey

    const { apiKey, baseUrl, connected } = await resolveStoredKeyForProvider(
      supabase,
      accountId,
      providerParam,
    )

    let models: DiscoveredModelSummary[] = []
    let source: 'live' | 'curated' = 'curated'
    let error: string | undefined

    try {
      models = await discoverProviderModels(providerParam, apiKey, baseUrl)
      source = apiKey || providerParam === 'ollama' ? 'live' : 'curated'
    } catch (err) {
      error = (err as Error)?.message || 'Failed to query live provider endpoint'
      const presets = AI_PROVIDER_MODEL_PRESETS[providerParam] || []
      models = presets.map((p) => ({
        id: p.id,
        name: p.label,
        providerKey: providerParam,
      }))
      source = 'curated'
    }

    return NextResponse.json({
      models,
      discovered: models,
      count: models.length,
      source,
      connected,
      error,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/models/discover (admin+)
 *
 * Runs an on-demand zero-generation-token discovery sweep against the account's
 * connected AI providers, or against a specified single provider.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-models-discover:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as {
      provider_id?: string
      provider?: string
      api_key?: string
      base_url?: string
    }

    // Single-provider discovery request
    if (body?.provider) {
      const providerKey = body.provider as AiProviderKey
      let apiKey = body.api_key?.trim()
      let baseUrl = body.base_url?.trim()
      let connected = Boolean(apiKey)

      if (!apiKey) {
        const stored = await resolveStoredKeyForProvider(supabase, accountId, providerKey)
        apiKey = stored.apiKey
        if (!baseUrl) baseUrl = stored.baseUrl
        connected = stored.connected
      }

      let models: DiscoveredModelSummary[] = []
      let source: 'live' | 'curated' = 'curated'
      let error: string | undefined

      try {
        models = await discoverProviderModels(providerKey, apiKey, baseUrl)
        source = apiKey || providerKey === 'ollama' ? 'live' : 'curated'
      } catch (err) {
        error = (err as Error)?.message || 'Failed to query live provider endpoint'
        const presets = AI_PROVIDER_MODEL_PRESETS[providerKey] || []
        models = presets.map((p) => ({
          id: p.id,
          name: p.label,
          providerKey,
        }))
        source = 'curated'
      }

      return NextResponse.json({
        models,
        discovered: models,
        count: models.length,
        source,
        connected,
        error,
      })
    }

    // Provider sweep across active registered providers
    let query = supabase
      .from('ai_providers')
      .select('id, provider_key, base_url, is_enabled')
      .eq('account_id', accountId)
      .eq('is_enabled', true)

    if (body?.provider_id) {
      query = query.eq('id', body.provider_id)
    }

    const { data: providers, error: pErr } = await query

    if (pErr) {
      console.error('[ai/models/discover POST] fetch providers error:', pErr)
      return NextResponse.json({ error: 'Failed to fetch AI providers' }, { status: 500 })
    }

    if (!providers || providers.length === 0) {
      return NextResponse.json({
        discovered: [],
        count: 0,
        message: 'No active AI providers found to discover models from',
      })
    }

    // Retrieve existing catalog model IDs to mark matches
    const { data: catalogRows } = await supabase.from('model_catalog').select('id')
    const catalogIds = new Set<string>((catalogRows || []).map((r: { id: string }) => r.id))

    const allDiscovered: DiscoveredModelSummary[] = []
    const discoveryErrors: { provider: string; error: string }[] = []

    for (const p of providers) {
      const providerKey = p.provider_key as AiProviderKey

      try {
        let apiKey: string | undefined

        // If provider requires key, retrieve and decrypt
        if (providerKey !== 'ollama') {
          const { data: cred } = await supabase
            .from('ai_provider_credentials')
            .select('encrypted_api_key')
            .eq('provider_id', p.id)
            .eq('account_id', accountId)
            .maybeSingle()

          if (cred?.encrypted_api_key) {
            apiKey = decrypt(cred.encrypted_api_key)
          }
        }

        const models = await discoverProviderModels(providerKey, apiKey, p.base_url)

        for (const m of models) {
          m.isCatalogMatch = catalogIds.has(m.id)
          allDiscovered.push(m)
        }
      } catch (err) {
        console.warn(`[ai/models/discover] Error discovering models for ${providerKey}:`, err)
        discoveryErrors.push({
          provider: providerKey,
          error: (err as Error)?.message || 'Failed to connect to provider endpoint',
        })
      }
    }

    return NextResponse.json({
      discovered: allDiscovered,
      count: allDiscovered.length,
      errors: discoveryErrors.length > 0 ? discoveryErrors : undefined,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
