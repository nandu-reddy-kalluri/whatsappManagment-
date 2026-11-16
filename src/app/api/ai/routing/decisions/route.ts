import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

/**
 * GET /api/ai/routing/decisions
 *
 * Returns paginated routing decision records with operator explanations (ROUT-03).
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { searchParams } = new URL(request.url)

    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10)))
    const offset = Math.max(0, parseInt(searchParams.get('offset') || '0', 10))
    const conversationId = searchParams.get('conversationId')
    const agentId = searchParams.get('agentId')
    const strategy = searchParams.get('strategy')

    let query = supabase
      .from('ai_routing_decisions')
      .select('*', { count: 'exact' })
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)

    if (conversationId) {
      query = query.eq('conversation_id', conversationId)
    }
    if (agentId) {
      query = query.eq('agent_id', agentId)
    }
    if (strategy) {
      query = query.eq('strategy', strategy)
    }

    const { data, count, error } = await query

    if (error) {
      return NextResponse.json(
        { error: `Failed to fetch routing decisions: ${error.message}` },
        { status: 500 },
      )
    }

    return NextResponse.json({
      decisions: data || [],
      total: count || 0,
      limit,
      offset,
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}

