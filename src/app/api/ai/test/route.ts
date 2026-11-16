import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/test  (admin+)
 *
 * "Test key" button: validate a candidate provider/model/key against
 * the provider WITHOUT saving. When `api_key` is omitted the stored
 * key is used, so an admin can re-test an existing config (e.g. after
 * changing the model). Returns `{ ok: true }` on success, 400 with the
 * provider's message on failure.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }

    const provider = body.provider as AiProvider
    const VALID_PROVIDERS: AiProvider[] = [
      'openai',
      'anthropic',
      'google_gemini',
      'xai',
      'deepseek',
      'mistral',
      'groq',
      'together',
      'ollama',
      'openai_compatible',
    ]
    if (!VALID_PROVIDERS.includes(provider)) {
      return NextResponse.json(
        { error: t('ai.providerInvalid') },
        { status: 400 },
      )
    }
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) {
      return NextResponse.json({ error: t('ai.modelRequired') }, { status: 400 })
    }
    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''
    let existing: { api_key: string; provider: AiProvider; base_url: string | null } | null = null

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    let apiKeyPlain = rawKey
    if (!apiKeyPlain || provider === 'openai_compatible' || provider === 'ollama') {
      const { data } = await supabase
        .from('ai_configs')
        .select('api_key, provider, base_url')
        .eq('account_id', accountId)
        .maybeSingle()
      existing = data as unknown as { api_key: string; provider: AiProvider; base_url: string | null } | null
    }
    let baseUrl: string | null = null
    if (provider === 'openai_compatible' || provider === 'ollama') {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === provider
          ? (existing.base_url ?? '').trim()
          : ''
      if (provider === 'openai_compatible' && !candidate) {
        return NextResponse.json({ error: t('ai.baseUrlRequired'), code: 'invalid_base_url' }, { status: 400 })
      }
      if (candidate) {
        try {
          normalizeOpenAiCompatibleBaseUrl(candidate)
        } catch (err) {
          return NextResponse.json({ error: err instanceof AiError ? err.message : t('ai.baseUrlInvalid'), code: 'invalid_base_url' }, { status: 400 })
        }
        baseUrl = candidate
      }
    }

    if (!apiKeyPlain && provider !== 'ollama') {
      // 1. Try finding in ai_providers + ai_provider_credentials
      try {
        const { data: provData } = await supabase
          .from('ai_providers')
          .select('id, provider_key, base_url, is_enabled')
          .eq('account_id', accountId)

        const provList = Array.isArray(provData) ? provData : provData ? [provData] : []
        const match = provList.find(
          (p: { id?: string; provider_key?: string; is_enabled?: boolean }) =>
            p && p.provider_key === provider && p.is_enabled !== false,
        )

        if (match?.id) {
          const { data: credData } = await supabase
            .from('ai_provider_credentials')
            .select('encrypted_api_key, provider_id, status')
            .eq('account_id', accountId)

          const credList = Array.isArray(credData) ? credData : credData ? [credData] : []
          const activeCred = credList.find(
            (c: { provider_id?: string; status?: string; encrypted_api_key?: string }) =>
              c && c.provider_id === match.id && c.status === 'active',
          )

          if (activeCred?.encrypted_api_key) {
            apiKeyPlain = decrypt(activeCred.encrypted_api_key)
            if (!baseUrl && match.base_url) {
              baseUrl = match.base_url
            }
          }
        }
      } catch {
        // Mock or non-matching schema, fall through to ai_configs
      }

      // 2. Fall back to existing ai_configs
      if (!apiKeyPlain) {
        if (!existing?.api_key || !canReuseStoredAiKey(existing, provider, baseUrl)) {
          return NextResponse.json(
            { error: t('ai.enterApiKey') },
            { status: 400 },
          )
        }
        try {
          apiKeyPlain = decrypt(existing.api_key)
        } catch {
          return NextResponse.json(
            { error: t('ai.storedKeyReenter') },
            { status: 400 },
          )
        }
      }
    }

    try {
      await validateAiCredentials({
        provider,
        model,
        apiKey: apiKeyPlain || (provider === 'ollama' ? 'ollama-local' : ''),
        baseUrl,
        systemPrompt: null,
        isActive: true,
        autoReplyEnabled: false,
        autoReplyMaxPerConversation: 3,
        handoffAgentId: null,
        embeddingsApiKey: null,
      })
    } catch (err) {
      if (err instanceof AiError) {
        let userMessage = err.message
        if (
          err.status === 404 ||
          err.message.toLowerCase().includes('does not exist') ||
          err.message.toLowerCase().includes('not found')
        ) {
          userMessage = `Model "${model}" does not exist or your ${provider} API key does not have access to it. Please choose another model.`
        } else if (
          err.status === 401 ||
          err.code === 'invalid_key' ||
          err.message.toLowerCase().includes('unauthorized') ||
          err.message.toLowerCase().includes('authentication')
        ) {
          userMessage = `Authentication failed: Invalid API key for ${provider}.`
        } else if (
          err.status === 429 ||
          err.code === 'rate_limited' ||
          err.message.toLowerCase().includes('quota') ||
          err.message.toLowerCase().includes('credits')
        ) {
          userMessage = `Rate limit or quota exceeded for ${provider}: ${err.message}`
        }
        return NextResponse.json(
          { error: userMessage, code: err.code },
          { status: 400 },
        )
      }
      console.error('[ai/test] validation error:', err)
      return NextResponse.json(
        { error: t('ai.validateFailed') },
        { status: 400 },
      )
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
