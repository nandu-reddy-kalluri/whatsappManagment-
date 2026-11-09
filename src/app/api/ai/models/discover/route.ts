import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  discoverProviderModels,
  type DiscoveredModelSummary,
} from '@/lib/ai/models/catalog'
import type { AiProviderKey } from '@/lib/ai/types'

/**
 * POST /api/ai/models/discover (admin+)
 *
 * Runs an on-demand zero-generation-token discovery sweep against the account's
 * connected AI providers, querying their live model endpoints.
 *
 * Security & Reliability guarantees:
 * 1. Admin+ authorization enforced.
 * 2. Scoped strictly by account_id for multi-tenant isolation.
 * 3. Enforces 4000ms timeout per provider.
 * 4. Blocks SSRF and 3xx redirects.
 * 5. Partial provider failures are reported gracefully without failing the entire response.
 * 6. Decrypted keys are used in-memory and never exposed in the response.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-models-discover:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as {
      provider_id?: string
    }

    // Query active providers for this account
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

