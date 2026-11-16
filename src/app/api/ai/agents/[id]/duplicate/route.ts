import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { duplicateAgent } from '@/lib/ai/agents/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/ai/agents/[id]/duplicate
 *
 * Admin+ only endpoint to duplicate an existing AI agent.
 * Clones all identity, category, prompt, model, parameters, and tool definitions
 * into a new draft agent with a unique "[Copy] <Name>" identifier.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-agents-duplicate:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const cloned = await duplicateAgent(supabase, accountId, userId, id)

    return NextResponse.json({ agent: cloned }, { status: 201 })
  } catch (err) {
    const error = err as { message?: string }
    if (error.message?.includes('not found')) {
      return NextResponse.json({ error: 'Agent not found' }, { status: 404 })
    }
    return toErrorResponse(err)
  }
}

