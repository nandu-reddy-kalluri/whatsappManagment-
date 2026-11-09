import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  validateProviderCredentials,
} from '@/lib/ai/providers/registry'
import type { AiProviderKey } from '@/lib/ai/types'

/**
 * POST /api/ai/providers/[id]/validate  (admin+)
 *
 * Runs an on-demand zero-generation-token metadata ping to verify credentials.
 * Scoped strictly by account_id for multi-tenant isolation.
 *
 * Security & Integrity rules:
 * 1. Decrypts credentials in-memory using AES-256-GCM.
 * 2. Distinguishes genuine authentication failures (401/403) from transient
 *    network errors, timeouts (4000ms), 429 rate limits, or provider outages (5xx).
 * 3. Only genuine authentication failures or cryptographic decryption failures
 *    transition the credential status to 'invalid'.
 * 4. Never exposes plaintext keys or ciphertext in the response body or logs.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-providers-validate:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    // Verify provider belongs to caller's account
    const { data: provider, error: pErr } = await supabase
      .from('ai_providers')
      .select('id, provider_key, base_url, is_enabled')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    if (pErr) {
      console.error('[ai/providers/[id]/validate POST] fetch provider error:', pErr)
      return NextResponse.json({ error: 'Failed to find AI provider' }, { status: 500 })
    }

    if (!provider) {
      return NextResponse.json({ error: 'AI provider not found' }, { status: 404 })
    }

    // Verify credentials belong to caller's account and provider
    const { data: cred, error: cErr } = await supabase
      .from('ai_provider_credentials')
      .select('id, encrypted_api_key, status')
      .eq('provider_id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    if (cErr) {
      console.error('[ai/providers/[id]/validate POST] fetch credentials error:', cErr)
      return NextResponse.json({ error: 'Failed to fetch provider credentials' }, { status: 500 })
    }

    if (!cred) {
      return NextResponse.json({ error: 'Provider credentials not found' }, { status: 404 })
    }

    const nowIso = new Date().toISOString()

    // Decrypt credentials safely in memory
    let apiKey = ''
    try {
      apiKey = decrypt(cred.encrypted_api_key)
    } catch (decErr) {
      console.error('[ai/providers/[id]/validate POST] Decryption failed for provider:', id, decErr)
      // Tampering or invalid key detected: mark status invalid
      await supabase
        .from('ai_provider_credentials')
        .update({
          status: 'invalid',
          last_validated_at: nowIso,
        })
        .eq('provider_id', id)
        .eq('account_id', accountId)

      return NextResponse.json(
        {
          valid: false,
          status: 'invalid',
          error:
            'Failed to decrypt credentials. The encryption key may have changed or credentials were tampered with.',
        },
        { status: 400 },
      )
    }

    // Execute zero-generation-token metadata ping
    const validation = await validateProviderCredentials(
      provider.provider_key as AiProviderKey,
      apiKey,
      provider.base_url,
    )

    // Determine status update:
    // Only genuine authentication failures (401/403) transition status to 'invalid'.
    // Transient timeouts, rate limits (429), or provider outages (5xx) preserve existing status.
    let newStatus = cred.status
    if (validation.valid) {
      newStatus = 'active'
    } else if (validation.authFailed) {
      newStatus = 'invalid'
    }

    await supabase
      .from('ai_provider_credentials')
      .update({
        status: newStatus,
        last_validated_at: nowIso,
      })
      .eq('provider_id', id)
      .eq('account_id', accountId)

    return NextResponse.json({
      valid: validation.valid,
      status: newStatus,
      last_validated_at: nowIso,
      latencyMs: validation.latencyMs,
      authFailed: validation.authFailed,
      error: validation.error,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

