import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  listAgents,
  createAgent,
  validateAgentConfig,
} from '@/lib/ai/agents/service'
import type {
  AgentCategory,
  AgentStatus,
  AgentFilterOptions,
  CreateAgentInput,
} from '@/lib/ai/agents/types'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/agents
 *
 * Any member of the account (viewer+) may list configured AI agents.
 * Supports filtering by category, status, text search, and sorting.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-agents-get:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const url = new URL(request.url)
    const search = url.searchParams.get('search') || undefined
    const category = (url.searchParams.get('category') as AgentCategory | 'all') || undefined
    const status = (url.searchParams.get('status') as AgentStatus | 'all') || undefined
    const sortBy = (url.searchParams.get('sort') as AgentFilterOptions['sortBy']) || 'updatedAt'

    const filterOptions: AgentFilterOptions = {
      search,
      category,
      status,
      sortBy,
    }

    const { agents, total } = await listAgents(supabase, accountId, filterOptions)

    return NextResponse.json({ agents, total })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/agents
 *
 * Admin+ only endpoint to create a new AI Agent and its initial Version 1 snapshot.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-agents-post:${userId}`, RATE_LIMITS.publicApi)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as CreateAgentInput | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Request body must be a valid JSON object' }, { status: 400 })
    }

    const validation = validateAgentConfig(body)
    if (!validation.valid) {
      return NextResponse.json(
        { error: validation.errors[0], details: validation.errors },
        { status: 400 },
      )
    }

    const agent = await createAgent(supabase, accountId, userId, body)

    return NextResponse.json({ agent }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

