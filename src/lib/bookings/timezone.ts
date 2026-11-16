// ============================================================
// WACRM Universal Booking Engine — Timezone Utilities
//
// Invariants:
// 1. UTC Database Invariant: All booking slot_intervals are stored in UTC.
// 2. Business Timezone Context: Local dates and times are interpreted
//    strictly within the account's or branch's configured IANA timezone.
// 3. Daylight Saving Time (DST): Correctly calculates variable UTC offsets
//    across seasonal shifts (e.g. America/New_York, Europe/London).
// 4. Safe Fallback: Unknown or missing timezones default to Asia/Kolkata
//    without crashing or corrupting slot intervals.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

export const DEFAULT_BUSINESS_TIMEZONE = 'Asia/Kolkata'

/**
 * Validates whether a string is a valid IANA timezone name.
 */
export function isValidIanaTimezone(timeZone?: string | null): boolean {
  if (!timeZone || typeof timeZone !== 'string') return false
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timeZone.trim() })
    return true
  } catch {
    return false
  }
}

/**
 * Normalizes and validates an IANA timezone string, falling back safely if invalid.
 */
export function normalizeTimezone(
  timeZone?: string | null,
  fallback = DEFAULT_BUSINESS_TIMEZONE,
): string {
  if (timeZone && isValidIanaTimezone(timeZone)) {
    return timeZone.trim()
  }
  if (isValidIanaTimezone(fallback)) {
    return fallback.trim()
  }
  return DEFAULT_BUSINESS_TIMEZONE
}

/**
 * Converts a local calendar date (YYYY-MM-DD) and local clock time (HH:MM or HH:MM:SS)
 * in a specified IANA timezone to a precise UTC Date instance, accounting for DST.
 */
export function localDateTimeToUtc(
  dateStr: string,
  timeStr: string,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE,
): Date {
  const tz = normalizeTimezone(timeZone)

  const [yearStr, monthStr, dayStr] = dateStr.trim().split('-')
  const year = parseInt(yearStr, 10)
  const month = parseInt(monthStr, 10)
  const day = parseInt(dayStr, 10)

  const timeParts = timeStr.trim().split(':')
  const hours = parseInt(timeParts[0], 10)
  const minutes = parseInt(timeParts[1] || '0', 10)
  const seconds = parseInt(timeParts[2] || '0', 10)

  if (isNaN(year) || isNaN(month) || isNaN(day) || isNaN(hours) || isNaN(minutes)) {
    throw new Error(`Invalid date or time format provided: date="${dateStr}", time="${timeStr}"`)
  }

  // Initial estimate treating the clock digits as UTC
  const utcGuess = Date.UTC(year, month - 1, day, hours, minutes, seconds)

  // Configure formatter in the target business timezone
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  })

  function getOffsetMinutes(timestamp: number): number {
    const parts = dtf.formatToParts(new Date(timestamp))
    const map: Record<string, string> = {}
    for (const p of parts) {
      map[p.type] = p.value
    }

    const tzYear = parseInt(map.year, 10)
    const tzMonth = parseInt(map.month, 10)
    const tzDay = parseInt(map.day, 10)
    let tzHour = parseInt(map.hour, 10)
    if (tzHour === 24) tzHour = 0
    const tzMin = parseInt(map.minute, 10)
    const tzSec = parseInt(map.second, 10)

    const tzTimeAsUtc = Date.UTC(tzYear, tzMonth - 1, tzDay, tzHour, tzMin, tzSec)
    return (tzTimeAsUtc - timestamp) / 60000
  }

  // Calculate local offset at estimated instant
  const offsetMin = getOffsetMinutes(utcGuess)
  let resolvedTimestamp = utcGuess - offsetMin * 60000

  // Second pass: verify if DST transition shifts offset at resolved instant
  const finalOffsetMin = getOffsetMinutes(resolvedTimestamp)
  if (finalOffsetMin !== offsetMin) {
    resolvedTimestamp = utcGuess - finalOffsetMin * 60000
  }

  return new Date(resolvedTimestamp)
}

/**
 * Formats a PostgreSQL tstzrange string in UTC for the slot interval.
 * E.g.: '["2026-11-16T05:00:00.000Z","2026-11-16T05:15:00.000Z")'
 */
export function formatSlotIntervalUtc(
  dateStr: string,
  startTimeStr: string,
  endTimeStr: string,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE,
): string {
  const startUtc = localDateTimeToUtc(dateStr, startTimeStr, timeZone)
  const endUtc = localDateTimeToUtc(dateStr, endTimeStr, timeZone)

  if (endUtc.getTime() <= startUtc.getTime()) {
    throw new Error(
      `Slot end time (${endTimeStr}) must be chronologically after start time (${startTimeStr})`,
    )
  }

  return `["${startUtc.toISOString()}","${endUtc.toISOString()}")`
}

/**
 * Converts a UTC Date or ISO string to the local date and time in the specified timezone.
 */
export function utcToLocalDateTime(
  utcInstant: Date | string,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE,
): { dateStr: string; timeStr: string; formatted: string } {
  const tz = normalizeTimezone(timeZone)
  const date = typeof utcInstant === 'string' ? new Date(utcInstant) : utcInstant

  const dtf = new Intl.DateTimeFormat('en-CA', {
    // en-CA formats date as YYYY-MM-DD
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

  const parts = dtf.formatToParts(date)
  const map: Record<string, string> = {}
  for (const p of parts) {
    map[p.type] = p.value
  }

  let hour = map.hour || '00'
  if (hour === '24') hour = '00'

  const dateStr = `${map.year}-${map.month}-${map.day}`
  const timeStr = `${hour}:${map.minute}:${map.second}`

  const displayFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })

  return {
    dateStr,
    timeStr,
    formatted: displayFormatter.format(date),
  }
}

/**
 * Returns the day of the week (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
 * for a calendar date string (YYYY-MM-DD) in the specified timezone.
 */
export function getDayOfWeekInTimezone(
  dateStr: string,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE,
): number {
  const tz = normalizeTimezone(timeZone)
  // Evaluate at noon local time to avoid any edge of day boundaries
  const localDateAtNoon = localDateTimeToUtc(dateStr, '12:00:00', tz)

  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
  })
  const weekdayStr = dtf.format(localDateAtNoon)

  switch (weekdayStr) {
    case 'Sun':
      return 0
    case 'Mon':
      return 1
    case 'Tue':
      return 2
    case 'Wed':
      return 3
    case 'Thu':
      return 4
    case 'Fri':
      return 5
    case 'Sat':
      return 6
    default:
      return new Date(`${dateStr}T12:00:00Z`).getUTCDay()
  }
}

/**
 * Resolves the relevant business timezone for an account and optional branch.
 * Checks branch timezone first, then accounts.business_timezone, defaulting to Asia/Kolkata.
 */
export async function resolveAccountTimezone(
  supabase: SupabaseClient,
  accountId: string,
  branchId?: string | null,
): Promise<string> {
  try {
    if (branchId) {
      const { data: branch } = await supabase
        .from('branches')
        .select('timezone')
        .eq('id', branchId)
        .eq('account_id', accountId)
        .maybeSingle()

      if (branch?.timezone && isValidIanaTimezone(branch.timezone)) {
        return branch.timezone.trim()
      }
    }

    const { data: account } = await supabase
      .from('accounts')
      .select('business_timezone')
      .eq('id', accountId)
      .maybeSingle()

    if (account?.business_timezone && isValidIanaTimezone(account.business_timezone)) {
      return account.business_timezone.trim()
    }
  } catch (err) {
    console.warn('[timezone] Non-fatal error resolving timezone:', err)
  }

  return DEFAULT_BUSINESS_TIMEZONE
}
