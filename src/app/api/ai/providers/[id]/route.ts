import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  maskApiKey,
  validateProviderCredentials,
} from '@/lib/ai/providers/registry'
import type { AiProviderKey } from '@/lib/ai/types'

function bad(message: string, detail?: string) {
  return NextResponse.json(
    { error: message, ...(detail ? { detail } : {}) },
    { status: 400 },
  )
}

/**
 * PATCH /api/ai/providers/[id]  (admin+)
 *
 * Update an existing AI provider's display name, base URL, enabled status,
 * default flag, or replace its credentials.
 * Explicitly scopes all updates to the caller's account_id.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-providers-patch:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return bad('Invalid request body')
    }

    // Verify provider exists in this account (cross-tenant protection)
    const { data: existing, error: fetchErr } = await supabase
      .from('ai_providers')
      .select('id, provider_key, display_name, base_url, is_enabled, is_default')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    if (fetchErr) {
      console.error('[ai/providers/[id] PATCH] fetch error:', fetchErr)
      return NextResponse.json({ error: 'Failed to find AI provider' }, { status: 500 })
    }

    if (!existing) {
      return NextResponse.json({ error: 'AI provider not found' }, { status: 404 })
    }

    // Integrity rule: a disabled provider cannot be set as default
    const willBeDefault = typeof body.is_default === 'boolean' ? body.is_default : existing.is_default
    const willBeEnabled = typeof body.is_enabled === 'boolean' ? body.is_enabled : existing.is_enabled

    if (willBeDefault && !willBeEnabled) {
      return bad('A disabled provider cannot be set as the default provider')
    }

    const effectiveBaseUrl =
      'base_url' in body
        ? typeof body.base_url === 'string' && body.base_url.trim()
          ? body.base_url.trim()
          : null
        : existing.base_url

    // Handle credential replacement if api_key is supplied
    if (typeof body.api_key === 'string' && body.api_key.trim()) {
      const rawApiKey = body.api_key.trim()
      const validation = await validateProviderCredentials(
        existing.provider_key as AiProviderKey,
        rawApiKey,
        effectiveBaseUrl,
      )

      if (!validation.valid) {
        return bad(
          validation.error || 'Failed to validate new provider credentials',
          validation.detail,
        )
      }

      const encryptedKey = encrypt(rawApiKey)
      const keyHint = maskApiKey(rawApiKey)

      const { error: cErr } = await supabase
        .from('ai_provider_credentials')
        .update({
          encrypted_api_key: encryptedKey,
          key_hint: keyHint,
          status: 'active',
          last_validated_at: new Date().toISOString(),
        })
        .eq('provider_id', id)
        .eq('account_id', accountId)

      if (cErr) {
        console.error('[ai/providers/[id] PATCH] update credentials error:', cErr)
        return NextResponse.json({ error: 'Failed to update provider credentials' }, { status: 500 })
      }
    }

    // Build update patch for ai_providers
    const patch: Record<string, unknown> = {}
    if (typeof body.display_name === 'string' && body.display_name.trim()) {
      patch.display_name = body.display_name.trim()
    }
    if ('base_url' in body) {
      patch.base_url = effectiveBaseUrl
    }
    if (typeof body.is_enabled === 'boolean') {
      patch.is_enabled = body.is_enabled
    }
    if (typeof body.is_default === 'boolean') {
      patch.is_default = body.is_default
    }

    let updatedProvider = existing
    if (Object.keys(patch).length > 0) {
      const { data: updated, error: uErr } = await supabase
        .from('ai_providers')
        .update(patch)
        .eq('id', id)
        .eq('account_id', accountId)
        .select()
        .single()

      if (uErr) {
        console.error('[ai/providers/[id] PATCH] update provider error:', uErr)
        if (uErr.code === '23505') {
          return NextResponse.json(
            { error: 'A provider with this key and base URL already exists for this account' },
            { status: 409 },
          )
        }
        return NextResponse.json({ error: 'Failed to update AI provider' }, { status: 500 })
      }
      updatedProvider = updated
    }

    // Fetch refreshed credential metadata (NEVER exposing encrypted_api_key)
    const { data: cred } = await supabase
      .from('ai_provider_credentials')
      .select('id, key_hint, status, last_validated_at, created_at, updated_at')
      .eq('provider_id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    return NextResponse.json({
      provider: {
        ...updatedProvider,
        credential: cred || null,
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/providers/[id]  (admin+)
 *
 * Remove an AI provider and its associated credentials.
 * Cascading foreign key automatically cleans up credentials.
 * Explicitly scopes deletion by account_id.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-providers-delete:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    // Verify provider exists in caller's account
    const { data: existing, error: fErr } = await supabase
      .from('ai_providers')
      .select('id, is_default')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    if (fErr) {
      console.error('[ai/providers/[id] DELETE] fetch error:', fErr)
      return NextResponse.json({ error: 'Failed to find AI provider' }, { status: 500 })
    }

    if (!existing) {
      return NextResponse.json({ error: 'AI provider not found' }, { status: 404 })
    }

    const { error: dErr } = await supabase
      .from('ai_providers')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)

    if (dErr) {
      console.error('[ai/providers/[id] DELETE] delete error:', dErr)
      return NextResponse.json({ error: 'Failed to delete AI provider' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

