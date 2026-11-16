import { NextResponse, type NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { acknowledgeBudgetAlert } from '@/lib/analytics/alerts'

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('admin')

    const success = await acknowledgeBudgetAlert(supabase, accountId, id, userId)

    if (!success) {
      return NextResponse.json({ error: 'Alert not found or already acknowledged' }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

