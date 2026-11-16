import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { resolveAccountTimezone, formatSlotIntervalUtc } from '@/lib/bookings/timezone';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/bookings/[id]
 * Fetch single booking with resource, service, and contact details.
 */
export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { supabase, accountId } = await requireRole('viewer');
    const { id } = await context.params;

    const { data: booking, error } = await supabase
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
        services ( id, title, duration_minutes, price ),
        contacts ( id, name, phone, email )
      `)
      .eq('id', id)
      .eq('account_id', accountId)
      .single();

    if (error || !booking) {
      return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
    }

    return NextResponse.json({ booking });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * PATCH /api/bookings/[id]
 * Update booking status, notes, or reschedule.
 */
export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const { id } = await context.params;
    const body = await req.json();

    const { status, notes, bookingDate, startTime, endTime } = body;

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (status !== undefined) {
      const validStatuses = ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'];
      if (!validStatuses.includes(status)) {
        return NextResponse.json(
          { error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` },
          { status: 400 }
        );
      }
      updatePayload.status = status;
    }

    if (notes !== undefined) {
      updatePayload.notes = notes;
    }

    // If rescheduling
    if (bookingDate && startTime) {
      updatePayload.booking_date = bookingDate;
      const formattedStartTime = startTime.length === 5 ? `${startTime}:00` : startTime;
      updatePayload.start_time = formattedStartTime;

      let formattedEndTime = endTime;
      if (!formattedEndTime) {
        const [h, m] = startTime.split(':').map(Number);
        const endTotal = h * 60 + m + 15;
        const endH = Math.floor(endTotal / 60) % 24;
        const endM = endTotal % 60;
        formattedEndTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}:00`;
      } else if (formattedEndTime.length === 5) {
        formattedEndTime = `${formattedEndTime}:00`;
      }
      updatePayload.end_time = formattedEndTime;

      // Construct UTC slot interval for exclusion constraint using account timezone
      const businessTimezone = await resolveAccountTimezone(supabase, accountId);
      updatePayload.slot_interval = formatSlotIntervalUtc(
        bookingDate,
        formattedStartTime,
        formattedEndTime,
        businessTimezone
      );
    }

    const { data: updated, error } = await supabase
      .from('bookings')
      .update(updatePayload)
      .eq('id', id)
      .eq('account_id', accountId)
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
        resources ( id, name, department ),
        services ( id, title, price )
      `)
      .single();

    if (error) {
      if (error.code === '23P01' || error.message?.includes('exclude_overlapping_active_slots')) {
        return NextResponse.json(
          { error: 'Rescheduling conflict: An overlapping active booking already exists for this slot.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, booking: updated });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/bookings/[id]
 * Cancel or remove a booking.
 */
export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const { id } = await context.params;

    const { error } = await supabase
      .from('bookings')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Booking removed successfully.' });
  } catch (err) {
    return toErrorResponse(err);
  }
}
