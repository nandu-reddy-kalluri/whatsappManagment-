import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  runModelComparison,
  type ComparisonParameters,
} from '@/lib/ai/comparison'
import { logAiUsage } from '@/lib/ai/usage'
import { supabaseAdmin } from '@/lib/ai/admin-client'

export const dynamic = 'force-dynamic'

/**
 * POST /api/ai/compare
 *
 * Authenticated endpoint (viewer+) to test a single model or evaluate two models side-by-side.
 * Runs models concurrently, isolates failures, computes execution latency, token counts,
 * catalog-linked cost estimates, and delta comparisons.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-compare:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Request body must be a valid JSON object' }, { status: 400 })
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt || prompt.length > 8000) {
      return NextResponse.json(
        { error: 'Prompt is required and must be between 1 and 8000 characters' },
        { status: 400 },
      )
    }

    const modelA = typeof body.modelA === 'string' ? body.modelA.trim() : ''
    if (!modelA) {
      return NextResponse.json({ error: 'modelA is required' }, { status: 400 })
    }

    const modelB = typeof body.modelB === 'string' && body.modelB.trim().length > 0
      ? body.modelB.trim()
      : undefined

    // Parse parameters
    const rawParams = (body.parameters && typeof body.parameters === 'object' ? body.parameters : {}) as Record<string, unknown>
    const parameters: ComparisonParameters = {}

    if (typeof rawParams.temperature === 'number' && !isNaN(rawParams.temperature)) {
      parameters.temperature = Math.max(0, Math.min(2, rawParams.temperature))
    }

    if (typeof rawParams.maxTokens === 'number' && !isNaN(rawParams.maxTokens)) {
      parameters.maxTokens = Math.max(64, Math.min(4096, Math.round(rawParams.maxTokens)))
    }

    if (typeof rawParams.systemPrompt === 'string') {
      parameters.systemPrompt = rawParams.systemPrompt.slice(0, 4000)
    }

    const comparison = await runModelComparison(
      supabase,
      accountId,
      prompt,
      modelA,
      modelB,
      parameters,
    )

    // Best-effort usage logging via service-role
    try {
      const mode = comparison.mode === 'comparison' ? 'compare' : 'playground'
      const adminClient = supabaseAdmin()

      if (comparison.modelA.usage) {
        void logAiUsage(adminClient, {
          accountId,
          conversationId: null,
          mode,
          provider: comparison.modelA.providerKey,
          model: comparison.modelA.modelId,
          usage: comparison.modelA.usage,
        })
      }

      if (comparison.modelB?.usage) {
        void logAiUsage(adminClient, {
          accountId,
          conversationId: null,
          mode,
          provider: comparison.modelB.providerKey,
          model: comparison.modelB.modelId,
          usage: comparison.modelB.usage,
        })
      }
    } catch (logErr) {
      console.warn('[ai/compare POST] failed to log token usage:', logErr)
    }

    return NextResponse.json({ comparison })
  } catch (err) {
    return toErrorResponse(err)
  }
}

