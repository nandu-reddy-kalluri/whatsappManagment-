import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { resolveAccountTimezone, formatSlotIntervalUtc } from '@/lib/bookings/timezone';

/**
 * GET /api/bookings
 * List bookings for calendar/dashboard, filterable by date range and resource.
 */
export async function GET(req: NextRequest) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { searchParams } = new URL(req.url);

    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const resourceId = searchParams.get('resourceId');
    const status = searchParams.get('status');

    let query = supabase
      .from('bookings')
      .select(`
        id,
        account_id,
        contact_id,
        resource_id,
        service_id,
        branch_id,
        channel,
        booking_date,
        start_time,
        end_time,
        token_number,
        status,
        customer_name,
        customer_phone,
        notes,
        metadata,
        created_at,
        resources ( id, name, role_title, department ),
        services ( id, title, duration_minutes, price )
      `)
      .eq('account_id', accountId)
      .order('booking_date', { ascending: true })
      .order('start_time', { ascending: true });

    if (startDate) {
      query = query.gte('booking_date', startDate);
    }
    if (endDate) {
      query = query.lte('booking_date', endDate);
    }
    if (resourceId) {
      query = query.eq('resource_id', resourceId);
    }
    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data: bookings, error } = await query;
    if (error) {
      console.error('[api/bookings GET] query error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ bookings: bookings ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/bookings
 * Create a new appointment / walk-in booking.
 * Enforces atomic token generation and overlap-prevention via exclusion constraint.
 */
export async function POST(req: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const body = await req.json();

    const {
      resourceId,
      serviceId,
      branchId,
      bookingDate,
      startTime,
      endTime: userEndTime,
      customerName,
      customerPhone,
      channel = 'manual_reception',
      notes,
      metadata = {}
    } = body;

    if (!resourceId || !bookingDate || !startTime || !customerName || !customerPhone) {
      return NextResponse.json(
        { error: 'Missing required booking fields (resourceId, bookingDate, startTime, customerName, customerPhone).' },
        { status: 400 }
      );
    }

    // 1. Fetch resource to verify ownership
    const { data: resource, error: resErr } = await supabase
      .from('resources')
      .select('id, name, department, account_id')
      .eq('id', resourceId)
      .eq('account_id', accountId)
      .single();

    if (resErr || !resource) {
      return NextResponse.json({ error: 'Selected resource does not exist in this account.' }, { status: 404 });
    }

    // 2. Fetch service duration if serviceId provided
    let durationMinutes = 15;
    if (serviceId) {
      const { data: service } = await supabase
        .from('services')
        .select('duration_minutes, price')
        .eq('id', serviceId)
        .eq('account_id', accountId)
        .single();
      if (service?.duration_minutes) {
        durationMinutes = service.duration_minutes;
      }
    }

    // 3. Compute end_time if not provided
    let computedEndTime = userEndTime;
    if (!computedEndTime) {
      const [hours, minutes] = startTime.split(':').map(Number);
      const totalStartMin = hours * 60 + minutes;
      const totalEndMin = totalStartMin + durationMinutes;
      const endH = Math.floor(totalEndMin / 60) % 24;
      const endM = totalEndMin % 60;
      computedEndTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}:00`;
    }

    // Ensure format is HH:MM:SS
    const formattedStartTime = startTime.length === 5 ? `${startTime}:00` : startTime;
    const formattedEndTime = computedEndTime.length === 5 ? `${computedEndTime}:00` : computedEndTime;

    // 4. Construct UTC Range for exclusion constraint using account/branch timezone
    const businessTimezone = await resolveAccountTimezone(supabase, accountId, branchId);
    const slotInterval = formatSlotIntervalUtc(
      bookingDate,
      formattedStartTime,
      formattedEndTime,
      businessTimezone
    );

    // 5. Generate Atomic OPD Token
    let tokenNumber: number | null = null;
    try {
      const { data: tokenRes, error: tokenErr } = await supabase.rpc('fn_get_next_opd_token', {
        p_account_id: accountId,
        p_resource_id: resourceId,
        p_date: bookingDate
      });
      if (!tokenErr && typeof tokenRes === 'number') {
        tokenNumber = tokenRes;
      }
    } catch (e) {
      console.warn('[api/bookings] Non-blocking token generation error:', e);
    }

    // 6. Look up or auto-link contact
    let contactId: string | null = null;
    const { data: existingContact } = await supabase
      .from('contacts')
      .select('id')
      .eq('account_id', accountId)
      .eq('phone', customerPhone)
      .maybeSingle();

    if (existingContact) {
      contactId = existingContact.id;
    } else {
      // Create new contact
      const { data: newContact } = await supabase
        .from('contacts')
        .insert({
          account_id: accountId,
          name: customerName,
          phone: customerPhone,
          source: channel
        })
        .select('id')
        .maybeSingle();
      if (newContact) contactId = newContact.id;
    }

    // 7. Insert Booking (Protected by Exclusion Constraint against overlapping active slots)
    const { data: booking, error: insertErr } = await supabase
      .from('bookings')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        resource_id: resourceId,
        service_id: serviceId || null,
        branch_id: branchId || null,
        channel,
        booking_date: bookingDate,
        start_time: formattedStartTime,
        end_time: formattedEndTime,
        slot_interval: slotInterval,
        token_number: tokenNumber,
        status: 'confirmed',
        customer_name: customerName,
        customer_phone: customerPhone,
        notes: notes || null,
        metadata
      })
      .select(`
        id,
        token_number,
        booking_date,
        start_time,
        end_time,
        status,
        customer_name,
        customer_phone,
        channel,
        notes,
        metadata,
        resources ( id, name, department ),
        services ( id, title, price )
      `)
      .single();

    if (insertErr) {
      // Check for PostgreSQL exclusion violation (SQLSTATE 23P01)
      if (insertErr.code === '23P01' || insertErr.message?.includes('exclude_overlapping_active_slots')) {
        return NextResponse.json(
          {
            error: 'Double-booking conflict: This doctor/resource is already booked for an overlapping time slot. Please choose another time.'
          },
          { status: 409 }
        );
      }

      console.error('[api/bookings POST] insert error:', insertErr);
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, booking }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
