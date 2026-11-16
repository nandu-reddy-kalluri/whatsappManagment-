import { NextResponse, type NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkAndCreateBudgetAlerts, getBudgetAlerts } from '@/lib/analytics/alerts'

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const filterStatus = request.nextUrl.searchParams.get('status')

    // Run active threshold sweep
    await checkAndCreateBudgetAlerts(supabase, accountId)

    // Return current alerts (optionally filtered by status)
    const alerts = await getBudgetAlerts(supabase, accountId)
    const filtered = filterStatus ? alerts.filter((a) => a.status === filterStatus) : alerts

    return NextResponse.json(filtered, {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

