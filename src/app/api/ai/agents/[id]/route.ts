import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  getAgent,
  updateAgent,
  deleteAgent,
} from '@/lib/ai/agents/service'
import type { UpdateAgentInput } from '@/lib/ai/agents/types'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/agents/[id]
 *
 * Any member of the account (viewer+) may view agent details, active version,
 * and immutable version history.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-agents-get-id:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const result = await getAgent(supabase, accountId, id)
    if (!result) {
      return NextResponse.json({ error: 'Agent not found' }, { status: 404 })
    }

    return NextResponse.json({
      agent: result.agent,
      versions: result.versions,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PATCH /api/ai/agents/[id]
 *
 * Admin+ only endpoint to update an agent.
 * - If execution fields (prompt, model, temp, tokens, language, memory, tools) changed,
 *   a new immutable Version row is created (version_number = max + 1).
 * - If only metadata changed, the agent record is updated in-place.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-agents-patch-id:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as UpdateAgentInput | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Request body must be a valid JSON object' }, { status: 400 })
    }

    const updated = await updateAgent(supabase, accountId, userId, id, body)

    return NextResponse.json({ agent: updated })
  } catch (err) {
    const error = err as { message?: string }
    if (error.message === 'Agent not found') {
      return NextResponse.json({ error: 'Agent not found' }, { status: 404 })
    }
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/agents/[id]
 *
 * Admin+ only endpoint to delete an agent and its version history.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-agents-delete-id:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const existing = await getAgent(supabase, accountId, id)
    if (!existing) {
      return NextResponse.json({ error: 'Agent not found' }, { status: 404 })
    }

    await deleteAgent(supabase, accountId, id)

    return NextResponse.json({ success: true, id })
  } catch (err) {
    return toErrorResponse(err)
  }
}

