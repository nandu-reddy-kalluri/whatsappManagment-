import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';

/**
 * GET /api/resources
 * List resources for the active account (Doctors, Stylists, Agents).
 */
export async function GET(req: NextRequest) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { searchParams } = new URL(req.url);
    const department = searchParams.get('department');

    let query = supabase
      .from('resources')
      .select('*')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (department) {
      query = query.eq('department', department);
    }

    const { data: resources, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ resources: resources ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/resources
 * Create a new resource / doctor profile.
 */
export async function POST(req: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const body = await req.json();

    const { name, roleTitle, department, weeklySchedule, dailyCapacity = 40, metadata = {} } = body;

    if (!name) {
      return NextResponse.json({ error: 'Resource name is required.' }, { status: 400 });
    }

    const { data: resource, error } = await supabase
      .from('resources')
      .insert({
        account_id: accountId,
        name,
        role_title: roleTitle || null,
        department: department || null,
        weekly_schedule: weeklySchedule || [],
        daily_capacity: dailyCapacity,
        metadata
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, resource }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
