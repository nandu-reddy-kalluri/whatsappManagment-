import { NextResponse, type NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getSystemMonitoringReport } from '@/lib/analytics/monitoring'

export async function GET(request: NextRequest) {
  const requestId = request.headers.get('x-request-id') || crypto.randomUUID()
  try {
    const { supabase, accountId } = await requireRole('admin')

    const report = await getSystemMonitoringReport(supabase, accountId)

    return NextResponse.json(report, {
      headers: {
        'x-request-id': requestId,
        'Cache-Control': 'no-store, max-age=0',
      },
    })
  } catch (err) {
    const res = toErrorResponse(err)
    res.headers.set('x-request-id', requestId)
    return res
  }
}

