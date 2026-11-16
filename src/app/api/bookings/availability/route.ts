import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { resolveAccountTimezone, getDayOfWeekInTimezone } from '@/lib/bookings/timezone';

interface Shift {
  start: string; // "10:00"
  end: string;   // "14:30"
}

interface DaySchedule {
  day: number; // 0=Sunday, 1=Monday, ..., 6=Saturday
  shifts: Shift[];
}

/**
 * GET /api/bookings/availability
 * Computes available slots for a given resource and date.
 */
export async function GET(req: NextRequest) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { searchParams } = new URL(req.url);

    const resourceId = searchParams.get('resourceId');
    const dateStr = searchParams.get('date'); // YYYY-MM-DD
    const durationMinutes = Number(searchParams.get('durationMinutes')) || 15;

    if (!resourceId || !dateStr) {
      return NextResponse.json(
        { error: 'Missing required parameters: resourceId and date.' },
        { status: 400 }
      );
    }

    // 1. Fetch resource and schedule
    const { data: resource, error: resErr } = await supabase
      .from('resources')
      .select('id, name, department, weekly_schedule, is_active')
      .eq('id', resourceId)
      .eq('account_id', accountId)
      .single();

    if (resErr || !resource) {
      return NextResponse.json({ error: 'Resource not found.' }, { status: 404 });
    }

    if (!resource.is_active) {
      return NextResponse.json({
        available: false,
        reason: 'Resource is currently inactive.',
        slots: []
      });
    }

    // 2. Determine day of week in account business timezone
    const businessTimezone = await resolveAccountTimezone(supabase, accountId);
    const dayOfWeek = getDayOfWeekInTimezone(dateStr, businessTimezone);

    const weeklySchedule: DaySchedule[] = Array.isArray(resource.weekly_schedule)
      ? resource.weekly_schedule
      : [];

    const dayConfig = weeklySchedule.find((s) => s.day === dayOfWeek);

    if (!dayConfig || !dayConfig.shifts || dayConfig.shifts.length === 0) {
      return NextResponse.json({
        resourceId,
        resourceName: resource.name,
        date: dateStr,
        available: false,
        reason: 'No working shifts scheduled for this day (Day off).',
        slots: []
      });
    }

    // 3. Fetch existing active bookings for this date and resource
    const { data: activeBookings } = await supabase
      .from('bookings')
      .select('id, start_time, end_time, status')
      .eq('account_id', accountId)
      .eq('resource_id', resourceId)
      .eq('booking_date', dateStr)
      .not('status', 'in', '("cancelled","no_show")');

    const bookedIntervals = (activeBookings || []).map((b) => {
      const startParts = b.start_time.split(':').map(Number);
      const endParts = b.end_time.split(':').map(Number);
      return {
        startMin: startParts[0] * 60 + startParts[1],
        endMin: endParts[0] * 60 + endParts[1]
      };
    });

    // 4. Generate discrete slots for each shift
    const allSlots: Array<{
      startTime: string;
      endTime: string;
      available: boolean;
    }> = [];

    for (const shift of dayConfig.shifts) {
      const [startH, startM] = shift.start.split(':').map(Number);
      const [endH, endM] = shift.end.split(':').map(Number);

      const shiftStartMin = startH * 60 + startM;
      const shiftEndMin = endH * 60 + endM;

      let currentMin = shiftStartMin;

      while (currentMin + durationMinutes <= shiftEndMin) {
        const slotEndMin = currentMin + durationMinutes;

        // Check if overlaps with any active booking
        const hasOverlap = bookedIntervals.some((b) => {
          return currentMin < b.endMin && slotEndMin > b.startMin;
        });

        const slotStartH = Math.floor(currentMin / 60);
        const slotStartM = currentMin % 60;
        const slotEndH = Math.floor(slotEndMin / 60);
        const slotEndM = slotEndMin % 60;

        const startTimeFormatted = `${String(slotStartH).padStart(2, '0')}:${String(slotStartM).padStart(2, '0')}`;
        const endTimeFormatted = `${String(slotEndH).padStart(2, '0')}:${String(slotEndM).padStart(2, '0')}`;

        allSlots.push({
          startTime: startTimeFormatted,
          endTime: endTimeFormatted,
          available: !hasOverlap
        });

        currentMin += durationMinutes;
      }
    }

    const availableCount = allSlots.filter((s) => s.available).length;

    return NextResponse.json({
      resourceId,
      resourceName: resource.name,
      department: resource.department,
      date: dateStr,
      timezone: businessTimezone,
      available: availableCount > 0,
      totalSlots: allSlots.length,
      availableSlotsCount: availableCount,
      slots: allSlots
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
