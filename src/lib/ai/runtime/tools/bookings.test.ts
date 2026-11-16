import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { validateToolParameters } from './schemas'
import {
  executeCheckSlotAvailability,
  executeCommitBookingReservation,
} from './bookings'
import {
  executeToolCall,
  type ToolSandboxContext,
} from './executor'
import { ToolPermissionDeniedError } from '../types'
import type { AgentVersion } from '../../agents/types'

describe('Universal Booking AI Tools & Tenant Isolation Security', () => {
  const primaryAccountId = 'a0000000-0000-0000-0000-00000000000a'
  const secondaryAccountId = 'b0000000-0000-0000-0000-00000000000b'

  const mockAgentVersionWithTools: AgentVersion = {
    id: 'v-test-1',
    accountId: primaryAccountId,
    agentId: 'agent-1',
    versionNumber: 1,
    systemPrompt: 'Booking assistant',
    modelId: 'openai:gpt-4o',
    temperature: 0.7,
    maxTokens: 1024,
    responseLanguage: 'en',
    memoryType: 'conversation',
    toolsConfig: [
      {
        id: 'check_slot_availability',
        name: 'Check Slot Availability',
        description: 'Check available slots',
        type: 'system',
        enabled: true,
        parametersSchema: {},
      },
      {
        id: 'commit_booking_reservation',
        name: 'Commit Booking Reservation',
        description: 'Commit booking reservation',
        type: 'system',
        enabled: true,
        parametersSchema: {},
      },
    ],
    changeSummary: null,
    createdBy: null,
    createdAt: '2026-11-16T10:00:00Z',
  }

  const mockAgentVersionWithoutTools: AgentVersion = {
    ...mockAgentVersionWithTools,
    toolsConfig: [
      {
        id: 'check_slot_availability',
        name: 'Check Slot Availability',
        description: 'Check available slots',
        type: 'system',
        enabled: true,
        parametersSchema: {},
      },
      {
        id: 'commit_booking_reservation',
        name: 'Commit Booking Reservation',
        description: 'Commit booking reservation',
        type: 'system',
        enabled: false, // Disabled!
        parametersSchema: {},
      },
    ],
  }

  describe('1. Schema Parameter Isolation & Tamper Resistance', () => {
    it('validates correct check_slot_availability parameters', () => {
      const res = validateToolParameters('check_slot_availability', {
        date: '2026-11-20',
        resourceName: 'Dr. Srinivas',
        department: 'Cardiology',
      })
      expect(res.success).toBe(true)
      if (res.success) {
        expect(res.data).toEqual({
          date: '2026-11-20',
          resourceName: 'Dr. Srinivas',
          department: 'Cardiology',
        })
      }
    })

    it('rejects check_slot_availability with invalid date format', () => {
      const res = validateToolParameters('check_slot_availability', {
        date: '20-11-2026',
      })
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('YYYY-MM-DD')
      }
    })

    it('strips injected accountId and prevents parameter override', () => {
      const res = validateToolParameters('commit_booking_reservation', {
        resourceName: 'Dr. Srinivas',
        date: '2026-11-20',
        startTime: '10:30',
        customerName: 'Nanda Kishore',
        customerPhone: '+919876543210',
        accountId: secondaryAccountId, // Injected malicious tenant ID
      })
      expect(res.success).toBe(true)
      if (res.success) {
        const data = res.data as Record<string, unknown>
        expect(data['accountId']).toBeUndefined()
        expect(data['customerName']).toBe('Nanda Kishore')
      }
    })

    it('rejects commit_booking_reservation when customer details are missing', () => {
      const res = validateToolParameters('commit_booking_reservation', {
        resourceName: 'Dr. Srinivas',
        date: '2026-11-20',
        startTime: '10:30',
      })
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.error).toContain('Customer name is required')
      }
    })
  })

  describe('2. Trusted Server-Side Context & Cross-Tenant Defense', () => {
    it('always scopes resource lookups to context.accountId and blocks other tenant resources', async () => {
      const queriedFilters: Record<string, unknown>[] = []

      const createChain = () => {
        const chain: Record<string, unknown> = {}
        chain.select = vi.fn().mockReturnValue(chain)
        chain.eq = vi.fn((col: string, val: unknown) => {
          queriedFilters.push({ col, val })
          return chain
        })
        chain.ilike = vi.fn().mockReturnValue(chain)
        chain.limit = vi.fn().mockReturnValue(chain)
        chain.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
        return chain
      }

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'resources') {
            return createChain()
          }
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }
        }),
      }

      const context: ToolSandboxContext = {
        accountId: primaryAccountId,
        agentVersion: mockAgentVersionWithTools,
        executionId: 'exec-sec-1',
        supabase: mockSupabase as unknown as SupabaseClient,
      }

      const result = (await executeCheckSlotAvailability(
        { date: '2026-11-20', resourceName: 'Dr. Bob' },
        context,
      )) as Record<string, unknown>

      expect(result['available']).toBe(false)
      expect(result['message']).toContain('No active doctors or staff found')
      // Verify account_id filter was strictly bound to context.accountId
      const accountFilter = queriedFilters.find((f) => f['col'] === 'account_id')
      expect(accountFilter).toBeDefined()
      expect(accountFilter?.['val']).toBe(primaryAccountId)
    })
  })

  describe('3. Unauthorized Tool Call Rejection', () => {
    it('throws ToolPermissionDeniedError when commit_booking_reservation is disabled', async () => {
      const mockSupabase = {
        from: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis() }),
      }

      const context: ToolSandboxContext = {
        accountId: primaryAccountId,
        agentVersion: mockAgentVersionWithoutTools,
        executionId: 'exec-sec-2',
        supabase: mockSupabase as unknown as SupabaseClient,
      }

      await expect(
        executeToolCall(
          {
            toolCallId: 'call-unauth-1',
            toolName: 'commit_booking_reservation',
            parameters: {
              resourceName: 'Dr. Srinivas',
              date: '2026-11-20',
              startTime: '10:30',
              customerName: 'Alice',
              customerPhone: '+919876543201',
            },
          },
          context,
        ),
      ).rejects.toThrow(ToolPermissionDeniedError)
    })
  })

  describe('4. Confirmation Safety Guarantee', () => {
    it('returns conflict error and produces NO booking ID or false confirmation on DB conflict', async () => {
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'accounts') {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn().mockResolvedValue({
                data: { business_timezone: 'Asia/Kolkata' },
                error: null,
              }),
            }
          }
          if (table === 'resources') {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              ilike: vi.fn().mockReturnThis(),
              limit: vi.fn().mockResolvedValue({
                data: [{ id: 'res-1', name: 'Dr. Srinivas', department: 'Cardiology' }],
                error: null,
              }),
            }
          }
          if (table === 'contacts') {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'contact-1' }, error: null }),
            }
          }
          if (table === 'bookings') {
            return {
              insert: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: null,
                error: {
                  code: '23P01',
                  message: 'conflicting key value violates exclusion constraint "exclude_overlapping_active_slots"',
                },
              }),
            }
          }
          return {}
        }),
        rpc: vi.fn().mockResolvedValue({ data: 1, error: null }),
      }

      const context: ToolSandboxContext = {
        accountId: primaryAccountId,
        agentVersion: mockAgentVersionWithTools,
        executionId: 'exec-sec-3',
        supabase: mockSupabase as unknown as SupabaseClient,
      }

      const result = (await executeCommitBookingReservation(
        {
          resourceName: 'Dr. Srinivas',
          date: '2026-11-20',
          startTime: '10:30',
          customerName: 'Nanda Kishore',
          customerPhone: '+919876543210',
        },
        context,
      )) as Record<string, unknown>

      expect(result['success']).toBe(false)
      expect(result['conflict']).toBe(true)
      expect(result['error']).toContain('Slot Conflict')
      expect(result['bookingId']).toBeUndefined()
      expect(result['tokenNumber']).toBeUndefined()
    })
  })
})
