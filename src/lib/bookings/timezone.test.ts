import { describe, it, expect } from 'vitest'
import {
  isValidIanaTimezone,
  normalizeTimezone,
  localDateTimeToUtc,
  formatSlotIntervalUtc,
  utcToLocalDateTime,
  getDayOfWeekInTimezone,
  DEFAULT_BUSINESS_TIMEZONE,
} from './timezone'

describe('Universal Booking Engine — Timezone Handling', () => {
  describe('Timezone Validation & Normalization', () => {
    it('recognizes valid IANA timezones', () => {
      expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true)
      expect(isValidIanaTimezone('America/New_York')).toBe(true)
      expect(isValidIanaTimezone('Europe/London')).toBe(true)
      expect(isValidIanaTimezone('UTC')).toBe(true)
    })

    it('rejects invalid or malformed timezones', () => {
      expect(isValidIanaTimezone('Mars/Olympus_Mons')).toBe(false)
      expect(isValidIanaTimezone('')).toBe(false)
      expect(isValidIanaTimezone(null)).toBe(false)
      expect(isValidIanaTimezone(undefined)).toBe(false)
    })

    it('normalizes invalid timezones to Asia/Kolkata fallback', () => {
      expect(normalizeTimezone('Invalid/Zone')).toBe(DEFAULT_BUSINESS_TIMEZONE)
      expect(normalizeTimezone(null)).toBe(DEFAULT_BUSINESS_TIMEZONE)
      expect(normalizeTimezone('Europe/London')).toBe('Europe/London')
    })
  })

  describe('localDateTimeToUtc Conversions', () => {
    describe('Asia/Kolkata (Fixed +05:30 UTC Offset)', () => {
      it('converts morning 10:30 IST to 05:00 UTC', () => {
        const utcDate = localDateTimeToUtc('2026-11-16', '10:30:00', 'Asia/Kolkata')
        expect(utcDate.toISOString()).toBe('2026-11-16T05:00:00.000Z')
      })

      it('converts evening 18:00 IST to 12:30 UTC', () => {
        const utcDate = localDateTimeToUtc('2026-11-16', '18:00', 'Asia/Kolkata')
        expect(utcDate.toISOString()).toBe('2026-11-16T12:30:00.000Z')
      })
    })

    describe('America/New_York (Daylight Saving Transitions)', () => {
      it('converts winter date (EST: UTC-5) correctly', () => {
        // In November, New York is in Eastern Standard Time (EST = UTC-5)
        const utcDate = localDateTimeToUtc('2026-11-16', '10:30:00', 'America/New_York')
        // 10:30 AM EST + 5h = 15:30 UTC
        expect(utcDate.toISOString()).toBe('2026-11-16T15:30:00.000Z')
      })

      it('converts summer date (EDT: UTC-4) during Daylight Saving Time', () => {
        // In July, New York is in Eastern Daylight Time (EDT = UTC-4)
        const utcDate = localDateTimeToUtc('2026-07-15', '10:30:00', 'America/New_York')
        // 10:30 AM EDT + 4h = 14:30 UTC
        expect(utcDate.toISOString()).toBe('2026-07-15T14:30:00.000Z')
      })
    })

    describe('Europe/London (GMT vs BST Transitions)', () => {
      it('converts summer date (BST: UTC+1) during British Summer Time', () => {
        const utcDate = localDateTimeToUtc('2026-07-15', '10:30:00', 'Europe/London')
        // 10:30 AM BST - 1h = 09:30 UTC
        expect(utcDate.toISOString()).toBe('2026-07-15T09:30:00.000Z')
      })

      it('converts winter date (GMT: UTC+0) during Greenwich Mean Time', () => {
        const utcDate = localDateTimeToUtc('2026-12-15', '10:30:00', 'Europe/London')
        // 10:30 AM GMT = 10:30 UTC
        expect(utcDate.toISOString()).toBe('2026-12-15T10:30:00.000Z')
      })
    })
  })

  describe('formatSlotIntervalUtc', () => {
    it('produces valid PostgreSQL tstzrange string in UTC for Asia/Kolkata', () => {
      const interval = formatSlotIntervalUtc('2026-11-16', '10:30:00', '10:45:00', 'Asia/Kolkata')
      expect(interval).toBe('["2026-11-16T05:00:00.000Z","2026-11-16T05:15:00.000Z")')
    })

    it('produces valid PostgreSQL tstzrange string in UTC for America/New_York (EST)', () => {
      const interval = formatSlotIntervalUtc('2026-11-16', '09:00', '09:30', 'America/New_York')
      expect(interval).toBe('["2026-11-16T14:00:00.000Z","2026-11-16T14:30:00.000Z")')
    })

    it('throws error if end time is equal to or earlier than start time', () => {
      expect(() => {
        formatSlotIntervalUtc('2026-11-16', '11:00', '10:00', 'Asia/Kolkata')
      }).toThrow('Slot end time (10:00) must be chronologically after start time (11:00)')
    })
  })

  describe('utcToLocalDateTime', () => {
    it('reconstructs local Indian time from UTC instant', () => {
      const local = utcToLocalDateTime('2026-11-16T05:00:00.000Z', 'Asia/Kolkata')
      expect(local.dateStr).toBe('2026-11-16')
      expect(local.timeStr).toBe('10:30:00')
    })

    it('reconstructs local New York time from UTC instant', () => {
      const local = utcToLocalDateTime('2026-11-16T15:30:00.000Z', 'America/New_York')
      expect(local.dateStr).toBe('2026-11-16')
      expect(local.timeStr).toBe('10:30:00')
    })
  })

  describe('getDayOfWeekInTimezone', () => {
    it('returns Monday (1) for 2026-11-16 in Asia/Kolkata', () => {
      expect(getDayOfWeekInTimezone('2026-11-16', 'Asia/Kolkata')).toBe(1)
    })

    it('returns Monday (1) for 2026-11-16 in America/New_York', () => {
      expect(getDayOfWeekInTimezone('2026-11-16', 'America/New_York')).toBe(1)
    })
  })
})
