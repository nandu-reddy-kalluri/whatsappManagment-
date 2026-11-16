import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  loadMemoryContext,
  formatMemoryForPrompt,
  type MemoryContext,
} from './memory'
import type { SupabaseClient } from '@supabase/supabase-js'

describe('Central Agent Runtime: Multi-Tier Conversational Memory (Plan 04-03)', () => {
  const accountId = 'acc-tenant-alpha-123'
  const foreignAccountId = 'acc-tenant-intruder-999'
  const conversationId = 'conv-test-456'
  const contactId = 'contact-test-789'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ------------------------------------------------------------
  // Helper to build a flexible mock Supabase client
  // ------------------------------------------------------------
  interface MockDbOptions {
    conversations?: Array<Record<string, unknown>>
    messages?: Array<Record<string, unknown>>
    contacts?: Array<Record<string, unknown>>
    convError?: Error | null
    msgError?: Error | null
    contactError?: Error | null
  }

  function createMockDb(opts: MockDbOptions = {}) {
    const conversations = opts.conversations ?? []
    const messages = opts.messages ?? []
    const contacts = opts.contacts ?? []

    const fromMock = vi.fn((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn(() => {
            const filters: Record<string, unknown> = {}
            const chain = {
              eq: vi.fn((col: string, val: unknown) => {
                filters[col] = val
                return chain
              }),
              maybeSingle: vi.fn(async () => {
                if (opts.convError) {
                  return { data: null, error: opts.convError }
                }
                const match = conversations.find((c) => {
                  return Object.entries(filters).every(([k, v]) => c[k] === v)
                })
                return { data: match || null, error: null }
              }),
            }
            return chain
          }),
        }
      }

      if (table === 'messages') {
        return {
          select: vi.fn(() => {
            const filters: Record<string, unknown> = {}
            let gteCol: string | null = null
            let gteVal: unknown = null
            let orderCol: string | null = null
            let orderAsc: boolean | null = null
            let limitCount: number | null = null

            const chain = {
              eq: vi.fn((col: string, val: unknown) => {
                filters[col] = val
                return chain
              }),
              gte: vi.fn((col: string, val: unknown) => {
                gteCol = col
                gteVal = val
                return chain
              }),
              order: vi.fn((col: string, options?: { ascending: boolean }) => {
                orderCol = col
                orderAsc = options?.ascending ?? true
                return chain
              }),
              limit: vi.fn(async (limit: number) => {
                limitCount = limit
                if (opts.msgError) {
                  return { data: null, error: opts.msgError }
                }
                let res = messages.filter((m) => {
                  return Object.entries(filters).every(([k, v]) => m[k] === v)
                })

                if (gteCol && gteVal) {
                  res = res.filter((m) => {
                    const rowVal = String(m[gteCol!])
                    return rowVal >= String(gteVal)
                  })
                }

                if (orderCol) {
                  res.sort((a, b) => {
                    const aVal = String(a[orderCol!])
                    const bVal = String(b[orderCol!])
                    return orderAsc ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal)
                  })
                }

                if (limitCount !== null) {
                  res = res.slice(0, limitCount)
                }

                return { data: res, error: null }
              }),
            }
            return chain
          }),
        }
      }

      if (table === 'contacts') {
        return {
          select: vi.fn(() => {
            const filters: Record<string, unknown> = {}
            const chain = {
              eq: vi.fn((col: string, val: unknown) => {
                filters[col] = val
                return chain
              }),
              maybeSingle: vi.fn(async () => {
                if (opts.contactError) {
                  return { data: null, error: opts.contactError }
                }
                const match = contacts.find((c) => {
                  return Object.entries(filters).every(([k, v]) => c[k] === v)
                })
                return { data: match || null, error: null }
              }),
            }
            return chain
          }),
        }
      }

      return {}
    })

    return {
      from: fromMock,
    } as unknown as SupabaseClient
  }

  // ------------------------------------------------------------
  // 1. Tier 1: Stateless
  // ------------------------------------------------------------
  describe('Memory Tier 1: Stateless', () => {
    it('returns an empty messages array without making any DB queries', async () => {
      const mockDb = createMockDb()

      const result = await loadMemoryContext(
        mockDb,
        {
          accountId,
          conversationId,
          contactId,
        },
        'stateless',
      )

      expect(result.type).toBe('stateless')
      expect(result.messages).toEqual([])
      expect(result.truncated).toBe(false)
      expect(mockDb.from).not.toHaveBeenCalled()
    })

    it('treats legacy "none" memory type as stateless', async () => {
      const mockDb = createMockDb()

      const result = await loadMemoryContext(
        mockDb,
        {
          accountId,
          conversationId,
        },
        'none' as unknown as 'stateless',
      )

      expect(result.type).toBe('none')
      expect(result.messages).toEqual([])
      expect(result.truncated).toBe(false)
      expect(mockDb.from).not.toHaveBeenCalled()
    })
  })

  // ------------------------------------------------------------
  // 2. Tier 2: Conversation Sliding Window
  // ------------------------------------------------------------
  describe('Memory Tier 2: Conversation', () => {
    it('retrieves sliding window bounded by 30 days and orders chronologically oldest-first', async () => {
      const now = Date.now()
      const t1 = new Date(now - 1000 * 60 * 10).toISOString() // 10 mins ago
      const t2 = new Date(now - 1000 * 60 * 5).toISOString()  // 5 mins ago
      const t3 = new Date(now - 1000 * 60 * 1).toISOString()  // 1 min ago

      const rawMessages = [
        {
          id: 'm-3',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'Third message (newest)',
          created_at: t3,
        },
        {
          id: 'm-2',
          conversation_id: conversationId,
          sender_type: 'agent',
          content_text: 'Second message',
          created_at: t2,
        },
        {
          id: 'm-1',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'First message (oldest)',
          created_at: t1,
        },
      ]

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId, contact_id: contactId }],
        messages: rawMessages,
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId },
        'conversation',
      )

      expect(result.type).toBe('conversation')
      expect(result.truncated).toBe(false)
      expect(result.messages).toHaveLength(3)

      // Verified oldest-first ordering
      expect(result.messages[0].content).toBe('First message (oldest)')
      expect(result.messages[0].role).toBe('user')
      expect(result.messages[1].content).toBe('Second message')
      expect(result.messages[1].role).toBe('assistant')
      expect(result.messages[2].content).toBe('Third message (newest)')
      expect(result.messages[2].role).toBe('user')
    })

    it('enforces custom maxMessages sliding window and flags truncated = true', async () => {
      const now = Date.now()
      const rawMessages = Array.from({ length: 6 }, (_, i) => ({
        id: `msg-${i}`,
        conversation_id: conversationId,
        sender_type: i % 2 === 0 ? 'customer' : 'agent',
        content_text: `Message ${i}`,
        created_at: new Date(now - (10 - i) * 60000).toISOString(),
      }))

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId }],
        messages: rawMessages,
      })

      // Request window of 3
      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId },
        'conversation',
        { maxMessages: 3 },
      )

      expect(result.messages).toHaveLength(3)
      expect(result.truncated).toBe(true)
      // Oldest-first among the sliced most recent turns (msg-3, msg-4, msg-5)
      expect(result.messages[0].content).toBe('Message 3')
      expect(result.messages[1].content).toBe('Message 4')
      expect(result.messages[2].content).toBe('Message 5')
    })

    it('filters out empty and whitespace-only messages', async () => {
      const now = Date.now()
      const rawMessages = [
        {
          id: 'm-empty-1',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: '   ',
          created_at: new Date(now - 30000).toISOString(),
        },
        {
          id: 'm-valid-2',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'Valid content',
          created_at: new Date(now - 10000).toISOString(),
        },
      ]

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId }],
        messages: rawMessages,
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId },
        'conversation',
      )

      expect(result.messages).toHaveLength(1)
      expect(result.messages[0].content).toBe('Valid content')
    })
  })

  // ------------------------------------------------------------
  // 3. Tier 3: Session (24-Hour Bounding)
  // ------------------------------------------------------------
  describe('Memory Tier 3: Session', () => {
    it('applies 24-hour cutoff and default limit of 20 messages', async () => {
      const now = Date.now()
      const inside24h = new Date(now - 1000 * 60 * 60 * 2).toISOString() // 2 hours ago
      const outside24h = new Date(now - 1000 * 60 * 60 * 25).toISOString() // 25 hours ago

      const rawMessages = [
        {
          id: 'm-old',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'Yesterday message outside 24h',
          created_at: outside24h,
        },
        {
          id: 'm-recent',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'Recent message within 24h',
          created_at: inside24h,
        },
      ]

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId }],
        messages: rawMessages,
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId },
        'session',
      )

      expect(result.type).toBe('session')
      expect(result.messages).toHaveLength(1)
      expect(result.messages[0].content).toBe('Recent message within 24h')
    })
  })

  // ------------------------------------------------------------
  // 4. Tier 4: Persistent (Sliding Window + Contact Enrichment)
  // ------------------------------------------------------------
  describe('Memory Tier 4: Persistent', () => {
    it('enriches conversation history with contact notes, tags, and custom attributes', async () => {
      const now = Date.now()
      const rawMessages = [
        {
          id: 'm-1',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'I want to follow up on my subscription',
          created_at: new Date(now - 60000).toISOString(),
        },
      ]

      const contactRecord = {
        id: contactId,
        account_id: accountId,
        notes: 'VIP customer, interested in enterprise tier',
        tags: ['vip', 'enterprise-lead'],
        custom_values: { annualSpend: 50000, region: 'EMEA' },
      }

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId, contact_id: contactId }],
        messages: rawMessages,
        contacts: [contactRecord],
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId, contactId },
        'persistent',
      )

      expect(result.type).toBe('persistent')
      expect(result.messages).toHaveLength(1)
      expect(result.contactNotes).toBe('VIP customer, interested in enterprise tier')
      expect(result.contactAttributes).toEqual({
        tags: ['vip', 'enterprise-lead'],
        customValues: { annualSpend: 50000, region: 'EMEA' },
      })
    })

    it('infers contactId from conversation record when not explicitly provided', async () => {
      const contactRecord = {
        id: 'contact-inferred-999',
        account_id: accountId,
        notes: 'Inferred contact note',
        tags: ['inferred'],
        custom_values: { tier: 'pro' },
      }

      const mockDb = createMockDb({
        conversations: [
          {
            id: conversationId,
            account_id: accountId,
            contact_id: 'contact-inferred-999',
          },
        ],
        contacts: [contactRecord],
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId }, // No explicit contactId passed
        'persistent',
      )

      expect(result.contactNotes).toBe('Inferred contact note')
      expect(result.contactAttributes?.tags).toEqual(['inferred'])
    })
  })

  // ------------------------------------------------------------
  // 5. Tenant Isolation Guarantees
  // ------------------------------------------------------------
  describe('Strict Compound Tenant Isolation', () => {
    it('returns empty messages when conversationId belongs to another account_id', async () => {
      // Conversation exists in DB, but belongs to foreignAccountId
      const foreignConversation = {
        id: conversationId,
        account_id: foreignAccountId,
        contact_id: 'contact-foreign',
      }
      const rawMessages = [
        {
          id: 'm-secret',
          conversation_id: conversationId,
          sender_type: 'customer',
          content_text: 'Top secret foreign tenant conversation data',
          created_at: new Date().toISOString(),
        },
      ]

      const mockDb = createMockDb({
        conversations: [foreignConversation],
        messages: rawMessages,
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId }, // Queried with tenant A's accountId
        'conversation',
      )

      // Zero message leakage
      expect(result.messages).toEqual([])
      expect(result.truncated).toBe(false)
    })

    it('returns undefined contact notes and attributes when contact belongs to another account_id', async () => {
      const foreignContact = {
        id: contactId,
        account_id: foreignAccountId,
        notes: 'Foreign tenant confidential profile',
        tags: ['foreign-vip'],
      }

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId, contact_id: contactId }],
        contacts: [foreignContact],
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId, contactId },
        'persistent',
      )

      expect(result.contactNotes).toBeUndefined()
      expect(result.contactAttributes).toBeUndefined()
    })

    it('prevents cross-tenant contact access even if conversationId is valid', async () => {
      const victimContact = {
        id: 'contact-victim-888',
        account_id: foreignAccountId,
        notes: 'Sensitive financial details',
        tags: ['high-worth'],
      }

      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId, contact_id: 'contact-legit' }],
        contacts: [victimContact],
      })

      const result = await loadMemoryContext(
        mockDb,
        { accountId, conversationId, contactId: 'contact-victim-888' },
        'persistent',
      )

      expect(result.contactNotes).toBeUndefined()
      expect(result.contactAttributes).toBeUndefined()
    })
  })

  // ------------------------------------------------------------
  // 6. Error Resilience & Boundary Conditions
  // ------------------------------------------------------------
  describe('Error Handling and Failures', () => {
    it('throws when conversation ownership query returns a database error', async () => {
      const mockDb = createMockDb({
        convError: new Error('Postgres connection pool exhausted'),
      })

      await expect(
        loadMemoryContext(mockDb, { accountId, conversationId }, 'conversation'),
      ).rejects.toThrow('Failed to verify conversation tenant ownership: Postgres connection pool exhausted')
    })

    it('throws when message loading returns a database error', async () => {
      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId }],
        msgError: new Error('Timeout reading table messages'),
      })

      await expect(
        loadMemoryContext(mockDb, { accountId, conversationId }, 'conversation'),
      ).rejects.toThrow('Failed to load messages for conversation: Timeout reading table messages')
    })

    it('throws when contact enrichment returns a database error', async () => {
      const mockDb = createMockDb({
        conversations: [{ id: conversationId, account_id: accountId, contact_id: contactId }],
        contactError: new Error('Disk read failure on contacts'),
      })

      await expect(
        loadMemoryContext(mockDb, { accountId, conversationId, contactId }, 'persistent'),
      ).rejects.toThrow('Failed to load contact enrichment: Disk read failure on contacts')
    })
  })

  // ------------------------------------------------------------
  // 7. formatMemoryForPrompt Formatting Helper
  // ------------------------------------------------------------
  describe('formatMemoryForPrompt', () => {
    it('prepends [Known Contact Context] system turn when notes and attributes exist', () => {
      const memory: MemoryContext = {
        type: 'persistent',
        messages: [
          { role: 'user', content: 'What is my plan status?' },
        ],
        contactNotes: 'Customer prefers morning WhatsApp replies.',
        contactAttributes: {
          tags: ['enterprise', 'renewed'],
          customValues: { accountManager: 'Alice' },
        },
        truncated: false,
      }

      const turns = formatMemoryForPrompt(memory)
      expect(turns).toHaveLength(2)

      const systemTurn = turns[0]
      expect(systemTurn.role).toBe('system')
      expect(systemTurn.content).toContain('[Known Contact Context]')
      expect(systemTurn.content).toContain('Notes: Customer prefers morning WhatsApp replies.')
      expect(systemTurn.content).toContain('Tags: enterprise, renewed')
      expect(systemTurn.content).toContain('Custom Attributes: {"accountManager":"Alice"}')

      const userTurn = turns[1]
      expect(userTurn.role).toBe('user')
      expect(userTurn.content).toBe('What is my plan status?')
    })

    it('omits system context turn when no contact notes or attributes exist', () => {
      const memory: MemoryContext = {
        type: 'conversation',
        messages: [
          { role: 'user', content: 'Hello' },
          { role: 'assistant', content: 'Hi there!' },
        ],
        truncated: false,
      }

      const turns = formatMemoryForPrompt(memory)
      expect(turns).toHaveLength(2)
      expect(turns[0].role).toBe('user')
      expect(turns[1].role).toBe('assistant')
    })

    it('returns empty array when memory has no messages and no contact context', () => {
      const memory: MemoryContext = {
        type: 'stateless',
        messages: [],
        truncated: false,
      }

      const turns = formatMemoryForPrompt(memory)
      expect(turns).toEqual([])
    })
  })
})
