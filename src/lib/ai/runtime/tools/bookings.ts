// ============================================================
// Central Agent Runtime — Universal Booking Tools
//
// 1. check_slot_availability: Queries live DB for matching resources & open slots
// 2. commit_booking_reservation: Commits booking with atomic token & overlap-lock
//
// Invariants:
// - Strict Tenant Isolation: Every query and mutation is scoped by context.accountId
// - Database Level Conflict Prevention: Catches PostgreSQL 23P01 exclusion constraint
// - Atomic Token Generation: Invokes fn_get_next_opd_token RPC
// ============================================================

import type { ToolSandboxContext } from './executor'
import type { CheckSlotAvailabilityInput, CommitBookingReservationInput } from './schemas'
import {
  resolveAccountTimezone,
  formatSlotIntervalUtc,
  getDayOfWeekInTimezone,
} from '@/lib/bookings/timezone'

interface Shift {
  start: string
  end: string
}

interface DaySchedule {
  day: number
  shifts: Shift[]
}

/**
 * Checks verified slot availability for doctors/resources.
 */
export async function executeCheckSlotAvailability(
  params: CheckSlotAvailabilityInput,
  context: ToolSandboxContext,
): Promise<unknown> {
  const { date, resourceName, department } = params

  // 1. Query resources in this account
  let query = context.supabase
    .from('resources')
    .select('id, name, department, role_title, weekly_schedule, is_active')
    .eq('account_id', context.accountId)
    .eq('is_active', true)

  if (resourceName) {
    query = query.ilike('name', `%${resourceName.trim()}%`)
  }

  if (department) {
    query = query.ilike('department', `%${department.trim()}%`)
  }

  const { data: resources, error: resErr } = await query

  if (resErr) {
    throw new Error(`Failed to query doctors/resources: ${resErr.message}`)
  }

  if (!resources || resources.length === 0) {
    return {
      available: false,
      message: `No active doctors or staff found${resourceName ? ` matching "${resourceName}"` : ''}${department ? ` in department "${department}"` : ''}.`,
      doctors: [],
    }
  }

  // 2. Determine day of week in account business timezone
  const businessTimezone = await resolveAccountTimezone(context.supabase, context.accountId)
  const dayOfWeek = getDayOfWeekInTimezone(date, businessTimezone)

  const results = []

  for (const resource of resources) {
    const weeklySchedule: DaySchedule[] = Array.isArray(resource.weekly_schedule)
      ? resource.weekly_schedule
      : []

    const dayConfig = weeklySchedule.find((s) => s.day === dayOfWeek)

    if (!dayConfig || !dayConfig.shifts || dayConfig.shifts.length === 0) {
      results.push({
        id: resource.id,
        name: resource.name,
        department: resource.department,
        roleTitle: resource.role_title,
        available: false,
        reason: 'Not scheduled on this day of the week',
        availableSlots: [],
      })
      continue
    }

    // 3. Fetch existing active bookings for this doctor and date
    const { data: activeBookings } = await context.supabase
      .from('bookings')
      .select('start_time, end_time')
      .eq('account_id', context.accountId)
      .eq('resource_id', resource.id)
      .eq('booking_date', date)
      .not('status', 'in', '("cancelled","no_show")')

    const bookedIntervals = (activeBookings || []).map((b) => {
      const startParts = (b.start_time as string).split(':').map(Number)
      const endParts = (b.end_time as string).split(':').map(Number)
      return {
        startMin: startParts[0] * 60 + startParts[1],
        endMin: endParts[0] * 60 + endParts[1],
      }
    })

    // 4. Generate 15-minute discrete slots
    const durationMinutes = 15
    const availableSlots: string[] = []

    for (const shift of dayConfig.shifts) {
      const [startH, startM] = shift.start.split(':').map(Number)
      const [endH, endM] = shift.end.split(':').map(Number)

      let currentMin = startH * 60 + startM
      const shiftEndMin = endH * 60 + endM

      while (currentMin + durationMinutes <= shiftEndMin) {
        const slotEndMin = currentMin + durationMinutes
        const hasOverlap = bookedIntervals.some(
          (b) => currentMin < b.endMin && slotEndMin > b.startMin,
        )

        if (!hasOverlap) {
          const h = Math.floor(currentMin / 60)
          const m = currentMin % 60
          availableSlots.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`)
        }

        currentMin += durationMinutes
      }
    }

    results.push({
      id: resource.id,
      name: resource.name,
      department: resource.department,
      roleTitle: resource.role_title,
      available: availableSlots.length > 0,
      totalAvailableSlots: availableSlots.length,
      availableSlots,
    })
  }

  const anyAvailable = results.some((r) => r.available)

  return {
    date,
    hasAvailability: anyAvailable,
    doctors: results,
    instruction: anyAvailable
      ? 'Present the available times clearly to the customer and ask them to confirm their preferred time along with their full name.'
      : 'Explain politely that no slots are available for the requested date/doctor and suggest alternative days or doctors.',
  }
}

/**
 * Commits a verified booking into the CRM calendar.
 */
export async function executeCommitBookingReservation(
  params: CommitBookingReservationInput,
  context: ToolSandboxContext,
): Promise<unknown> {
  const { resourceName, date, startTime, customerName, customerPhone, notes } = params

  // 1. Locate resource
  const { data: resources, error: resErr } = await context.supabase
    .from('resources')
    .select('id, name, department, role_title')
    .eq('account_id', context.accountId)
    .eq('is_active', true)
    .ilike('name', `%${resourceName.trim()}%`)
    .limit(1)

  if (resErr) {
    throw new Error(`Failed to lookup doctor/resource: ${resErr.message}`)
  }

  const resource = resources?.[0]
  if (!resource) {
    return {
      success: false,
      error: `Could not find any active doctor or specialist matching "${resourceName}". Please verify the doctor's name.`,
    }
  }

  // 2. Format start & end time (15-min default duration)
  const [hours, minutes] = startTime.split(':').map(Number)
  const totalStartMin = hours * 60 + minutes
  const totalEndMin = totalStartMin + 15
  const endH = Math.floor(totalEndMin / 60) % 24
  const endM = totalEndMin % 60

  const formattedStartTime = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`
  const formattedEndTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}:00`

  // 3. Construct UTC slot interval for exclusion constraint using business timezone
  const businessTimezone = await resolveAccountTimezone(context.supabase, context.accountId)
  const slotInterval = formatSlotIntervalUtc(
    date,
    formattedStartTime,
    formattedEndTime,
    businessTimezone,
  )

  // 4. Generate atomic daily OPD token
  let tokenNumber: number | null = null
  try {
    const { data: tokenRes, error: tokenErr } = await context.supabase.rpc(
      'fn_get_next_opd_token',
      {
        p_account_id: context.accountId,
        p_resource_id: resource.id,
        p_date: date,
      },
    )
    if (!tokenErr && typeof tokenRes === 'number') {
      tokenNumber = tokenRes
    }
  } catch (err) {
    console.warn('[bookings/tool] Non-fatal token generation error:', err)
  }

  // 5. Look up or auto-link contact
  let contactId: string | null = null
  const { data: existingContact } = await context.supabase
    .from('contacts')
    .select('id')
    .eq('account_id', context.accountId)
    .eq('phone', customerPhone)
    .maybeSingle()

  if (existingContact) {
    contactId = existingContact.id
  } else {
    const { data: newContact } = await context.supabase
      .from('contacts')
      .insert({
        account_id: context.accountId,
        name: customerName,
        phone: customerPhone,
        source: 'whatsapp',
      })
      .select('id')
      .maybeSingle()
    if (newContact) contactId = newContact.id
  }

  // 6. Insert booking record protected by database exclusion constraint
  const { data: booking, error: insertErr } = await context.supabase
    .from('bookings')
    .insert({
      account_id: context.accountId,
      contact_id: contactId,
      resource_id: resource.id,
      channel: 'whatsapp',
      booking_date: date,
      start_time: formattedStartTime,
      end_time: formattedEndTime,
      slot_interval: slotInterval,
      token_number: tokenNumber,
      status: 'confirmed',
      customer_name: customerName,
      customer_phone: customerPhone,
      notes: notes || null,
    })
    .select('id, token_number, booking_date, start_time, end_time, status')
    .single()

  if (insertErr) {
    // Check for PostgreSQL exclusion violation (SQLSTATE 23P01)
    if (
      insertErr.code === '23P01' ||
      insertErr.message?.includes('exclude_overlapping_active_slots')
    ) {
      return {
        success: false,
        conflict: true,
        error: `Slot Conflict: That time slot (${startTime}) with ${resource.name} is already booked or was just taken by another patient. Please offer an alternative slot.`,
      }
    }

    throw new Error(`Failed to commit booking: ${insertErr.message}`)
  }

  return {
    success: true,
    bookingId: booking.id,
    tokenNumber: booking.token_number,
    doctorName: resource.name,
    department: resource.department,
    date,
    time: startTime,
    customerName,
    message: `Appointment successfully confirmed with ${resource.name} on ${date} at ${startTime}. Token Number: #${booking.token_number ?? 1}.`,
  }
}
