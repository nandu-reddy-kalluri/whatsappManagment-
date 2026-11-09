import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  maskApiKey,
  validateProviderCredentials,
  PROVIDER_REGISTRY,
} from '@/lib/ai/providers/registry'
import type { AiProviderKey } from '@/lib/ai/types'

function bad(message: string, detail?: string) {
  return NextResponse.json(
    { error: message, ...(detail ? { detail } : {}) },
    { status: 400 },
  )
}

/**
 * GET /api/ai/providers
 *
 * Any member of the account (viewer+) may read the provider list.
 * Sensitive encrypted API keys are NEVER selected or returned —
 * only safe masked key hints (e.g. 'sk-...4a2b') and validation status.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()

    // Explicitly scope by account_id for multi-tenant isolation
    const { data: providers, error } = await supabase
      .from('ai_providers')
      .select(`
        id,
        account_id,
        provider_key,
        display_name,
        base_url,
        is_enabled,
        is_default,
        created_at,
        updated_at,
        ai_provider_credentials (
          id,
          key_hint,
          status,
          last_validated_at,
          created_at,
          updated_at
        )
      `)
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })

    if (error) {
      console.error('[ai/providers GET] fetch error:', error)
      return NextResponse.json({ error: 'Failed to load AI providers' }, { status: 500 })
    }

    const list = (providers || []).map((p: Record<string, unknown>) => {
      const credRaw = p.ai_provider_credentials
      const cred = Array.isArray(credRaw) ? credRaw[0] : credRaw
      return {
        id: p.id,
        account_id: p.account_id,
        provider_key: p.provider_key,
        display_name: p.display_name,
        base_url: p.base_url,
        is_enabled: p.is_enabled,
        is_default: p.is_default,
        created_at: p.created_at,
        updated_at: p.updated_at,
        credential: cred
          ? {
              id: (cred as Record<string, unknown>).id,
              key_hint: (cred as Record<string, unknown>).key_hint,
              status: (cred as Record<string, unknown>).status,
              last_validated_at: (cred as Record<string, unknown>).last_validated_at,
              created_at: (cred as Record<string, unknown>).created_at,
              updated_at: (cred as Record<string, unknown>).updated_at,
            }
          : null,
      }
    })

    return NextResponse.json({ providers: list })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/providers  (admin+)
 *
 * Connect a new AI provider to the account.
 * 1. Validates provider key against supported registry.
 * 2. Runs zero-generation-token metadata validation against the provider endpoint.
 * 3. Encrypts credentials server-side using AES-256-GCM.
 * 4. Persists connection and credentials strictly scoped by account_id.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-providers:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return bad('Invalid request body')
    }

    const providerKey = body.provider_key as AiProviderKey
    if (!providerKey || !PROVIDER_REGISTRY[providerKey]) {
      return bad('Invalid or unsupported AI provider key')
    }

    const providerDef = PROVIDER_REGISTRY[providerKey]
    const rawApiKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''

    if (providerDef.requiresKey !== false && !rawApiKey) {
      return bad(`API key is required for provider ${providerDef.displayName}`)
    }

    const rawBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : null
    const baseUrl = rawBaseUrl || (providerDef.requiresKey === false ? providerDef.defaultBaseUrl : null)

    const displayName =
      typeof body.display_name === 'string' && body.display_name.trim()
        ? body.display_name.trim()
        : providerDef.displayName

    const isEnabled = body.is_enabled !== false
    const isDefault = body.is_default === true

    if (isDefault && !isEnabled) {
      return bad('A disabled provider cannot be set as the default provider')
    }

    // Zero-generation-token metadata validation
    const validation = await validateProviderCredentials(
      providerKey,
      rawApiKey,
      baseUrl,
    )

    if (!validation.valid) {
      return bad(
        validation.error || 'Failed to validate provider credentials',
        validation.detail,
      )
    }

    // Encrypt credentials server-side via AES-256-GCM
    const encryptedKey = rawApiKey ? encrypt(rawApiKey) : encrypt('ollama_local_no_key')
    const keyHint = rawApiKey ? maskApiKey(rawApiKey) : 'local (no key)'

    // Insert provider with explicit account_id scoping
    const { data: newProvider, error: pErr } = await supabase
      .from('ai_providers')
      .insert({
        account_id: accountId,
        provider_key: providerKey,
        display_name: displayName,
        base_url: baseUrl,
        is_enabled: isEnabled,
        is_default: isDefault,
      })
      .select()
      .single()

    if (pErr) {
      console.error('[ai/providers POST] insert provider error:', pErr)
      if (pErr.code === '23505') {
        return NextResponse.json(
          { error: 'A provider with this key and base URL already exists for this account' },
          { status: 409 },
        )
      }
      return NextResponse.json({ error: 'Failed to create AI provider' }, { status: 500 })
    }

    // Insert credentials with composite foreign key (provider_id, account_id)
    const { data: newCred, error: cErr } = await supabase
      .from('ai_provider_credentials')
      .insert({
        provider_id: newProvider.id,
        account_id: accountId,
        encrypted_api_key: encryptedKey,
        key_hint: keyHint,
        status: 'active',
        last_validated_at: new Date().toISOString(),
      })
      .select('id, key_hint, status, last_validated_at, created_at, updated_at')
      .single()

    if (cErr) {
      console.error('[ai/providers POST] insert credentials error:', cErr)
      // Rollback provider insertion on credential failure
      await supabase
        .from('ai_providers')
        .delete()
        .eq('id', newProvider.id)
        .eq('account_id', accountId)
      return NextResponse.json({ error: 'Failed to persist provider credentials' }, { status: 500 })
    }

    return NextResponse.json(
      {
        provider: {
          ...newProvider,
          credential: newCred,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}

