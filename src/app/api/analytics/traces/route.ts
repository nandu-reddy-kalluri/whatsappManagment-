import { NextResponse, type NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getExecutionTraces } from '@/lib/analytics/traces'

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const url = new URL(request.url)
    const limit = Number(url.searchParams.get('limit')) || 50
    const offset = Number(url.searchParams.get('offset')) || 0
    const agentId = url.searchParams.get('agentId') || undefined
    const conversationId = url.searchParams.get('conversationId') || undefined

    const traces = await getExecutionTraces(supabase, accountId, {
      limit: Math.min(100, Math.max(1, limit)),
      offset: Math.max(0, offset),
      agentId,
      conversationId,
    })

    return NextResponse.json(traces, {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

