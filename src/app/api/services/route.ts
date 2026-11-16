import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';

/**
 * GET /api/services
 * List services for the active account.
 */
export async function GET(req: NextRequest) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { searchParams } = new URL(req.url);
    const category = searchParams.get('category');

    let query = supabase
      .from('services')
      .select('*')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .order('title', { ascending: true });

    if (category) {
      query = query.eq('category', category);
    }

    const { data: services, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ services: services ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/services
 * Create a new service / consultation offering.
 */
export async function POST(req: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const body = await req.json();

    const { title, description, durationMinutes = 15, bufferMinutes = 5, price = 0, category = 'opd', metadata = {} } = body;

    if (!title) {
      return NextResponse.json({ error: 'Service title is required.' }, { status: 400 });
    }

    const { data: service, error } = await supabase
      .from('services')
      .insert({
        account_id: accountId,
        title,
        description: description || null,
        duration_minutes: durationMinutes,
        buffer_minutes: bufferMinutes,
        price,
        category,
        metadata
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, service }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
