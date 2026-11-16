import { NextResponse, type NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { generateAnalyticsCsv, type ExportReportType } from '@/lib/analytics/export'
import { parseAnalyticsFilter } from '@/lib/analytics/params'

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const url = new URL(request.url)
    const type = (url.searchParams.get('type') || 'conversations') as ExportReportType
    const filter = parseAnalyticsFilter(url)

    const { filename, csv } = await generateAnalyticsCsv(supabase, accountId, type, filter)

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store, max-age=0',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

