import { NextResponse, type NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getAnalyticsOverview } from '@/lib/analytics/overview'
import { parseAnalyticsFilter } from '@/lib/analytics/params'

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const url = new URL(request.url)
    const filter = parseAnalyticsFilter(url)

    const data = await getAnalyticsOverview(supabase, accountId, filter)

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

