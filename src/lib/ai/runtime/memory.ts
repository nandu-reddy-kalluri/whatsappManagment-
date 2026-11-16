// ============================================================
// Central Agent Runtime — Multi-Tier Conversational Memory Manager
//
// Implements multi-tier conversational memory retrieval and prompt
// formatting with strict compound tenant isolation:
// 1. stateless: Zero history retained; isolated single-turn.
// 2. conversation: Sliding window (default 10 turns, last 30 days),
//    chronological oldest-first, strict conversation tenant ownership check.
// 3. session: 24-hour window, max 20 turns, chronological oldest-first.
// 4. persistent: Conversation sliding window PLUS CRM contact profile
//    enrichment (notes, tags, custom attributes) with compound account_id filter.
//
// Key Guarantees:
// - Compound account_id filter on all DB queries (never leak foreign tenant data).
// - Re-verifies conversation ownership before returning any message history.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentMemoryType } from '../agents/types'
import type { ConversationTurnMessage } from './types'
import { sanitizeUntrustedInput } from './safety'

export type RuntimeMemoryType = AgentMemoryType | 'stateless'

export interface MemoryContext {
  type: RuntimeMemoryType
  messages: ConversationTurnMessage[]
  contactNotes?: string
  contactAttributes?: {
    tags?: unknown
    customValues?: unknown
    [key: string]: unknown
  }
  truncated: boolean
}

export interface LoadMemoryInput {
  accountId: string
  conversationId?: string
  contactId?: string
}

export interface LoadMemoryOptions {
  maxMessages?: number
}

interface RawDbMessage {
  id?: string
  sender_type?: string
  content_type?: string
  content_text?: string | null
  content?: string | null
  role?: string
  created_at?: string
  is_internal?: boolean
}

/**
 * Maps raw database message rows to standard ConversationTurnMessage contracts.
 */
function mapSenderTypeToRole(
  senderType?: string,
  explicitRole?: string,
): ConversationTurnMessage['role'] {
  if (
    explicitRole === 'user' ||
    explicitRole === 'assistant' ||
    explicitRole === 'system' ||
    explicitRole === 'tool'
  ) {
    return explicitRole
  }

  const lower = (senderType || '').toLowerCase()
  if (lower === 'customer' || lower === 'user') return 'user'
  if (lower === 'agent' || lower === 'bot' || lower === 'assistant') return 'assistant'
  if (lower === 'system') return 'system'
  if (lower === 'tool') return 'tool'
  return 'user'
}

/**
 * Loads conversation memory context according to the specified memory tier.
 * Strictly verifies account_id tenant boundaries on all conversations and contacts.
 */
export async function loadMemoryContext(
  db: SupabaseClient,
  input: LoadMemoryInput,
  memoryType: RuntimeMemoryType,
  options?: LoadMemoryOptions,
): Promise<MemoryContext> {
  const { accountId, conversationId, contactId } = input

  // 1. Stateless tier (or 'none'): returns zero retained history
  if (memoryType === 'stateless' || (memoryType as string) === 'none') {
    return {
      type: memoryType,
      messages: [],
      truncated: false,
    }
  }

  // 2. Resolve parameters per memory tier
  const isSession = memoryType === 'session'
  const isPersistent = memoryType === 'persistent'

  // Default message limits:
  // - session: max 20 messages
  // - conversation / persistent: default 10 messages
  const defaultLimit = isSession ? 20 : 10
  const maxMessages =
    typeof options?.maxMessages === 'number' && options.maxMessages > 0
      ? options.maxMessages
      : defaultLimit

  // Date boundaries:
  // - session: last 24 hours (NOW() - 24 hours)
  // - conversation / persistent: last 30 days (NOW() - 30 days)
  const windowMs = isSession ? 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000
  const cutoffIso = new Date(Date.now() - windowMs).toISOString()

  let conversationContactId: string | undefined
  let messages: ConversationTurnMessage[] = []
  let truncated = false

  // 3. If conversationId is supplied, verify tenant ownership and load sliding window
  if (conversationId) {
    // Strictly verify that conversationId belongs to accountId
    const { data: conv, error: convError } = await db
      .from('conversations')
      .select('id, contact_id, account_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (convError) {
      throw new Error(`Failed to verify conversation tenant ownership: ${convError.message}`)
    }

    if (!conv) {
      // Foreign tenant or non-existent conversation -> return empty history
      // Note: for persistent, we will still check contact enrichment below if contactId provided
      messages = []
      truncated = false
    } else {
      conversationContactId = conv.contact_id || undefined

      // Query messages strictly for this verified conversation within cutoff window
      // Order newest-first to slice the latest turns, then reverse to chronological oldest-first
      const { data: rawRows, error: msgError } = await db
        .from('messages')
        .select('id, sender_type, content_type, content_text, created_at, is_internal')
        .eq('conversation_id', conversationId)
        .gte('created_at', cutoffIso)
        .order('created_at', { ascending: false })
        .limit((maxMessages + 1) * 2)

      if (msgError) {
        throw new Error(`Failed to load messages for conversation: ${msgError.message}`)
      }

      // Filter out internal notes — they are private to team operators and never exposed to the AI model
      const visibleRows = ((rawRows || []) as RawDbMessage[]).filter((r) => !r.is_internal)
      if (visibleRows.length > maxMessages) {
        truncated = true
      }

      const sliced = truncated ? visibleRows.slice(0, maxMessages) : visibleRows
      // Chronological oldest-first (created_at asc)
      const chronological = [...sliced].reverse()

      messages = chronological
        .map((m) => {
          const content = (m.content_text ?? m.content ?? '').trim()
          return {
            role: mapSenderTypeToRole(m.sender_type, m.role),
            content,
            createdAt: m.created_at,
          }
        })
        .filter((m) => Boolean(m.content))
    }
  }

  // 4. Contact Profile Enrichment for Persistent Memory Tier
  let contactNotes: string | undefined
  let contactAttributes: Record<string, unknown> | undefined

  if (isPersistent) {
    const targetContactId = contactId || conversationContactId
    if (targetContactId) {
      // Query contacts strictly isolating by compound account_id
      const { data: contact, error: contactError } = await db
        .from('contacts')
        .select('id, notes, tags, custom_values, account_id')
        .eq('id', targetContactId)
        .eq('account_id', accountId)
        .maybeSingle()

      if (contactError) {
        throw new Error(`Failed to load contact enrichment: ${contactError.message}`)
      }

      if (contact) {
        contactNotes = contact.notes ? String(contact.notes) : undefined
        contactAttributes = {
          tags: contact.tags ?? undefined,
          customValues: contact.custom_values ?? (contact as Record<string, unknown>).customValues ?? undefined,
        }
      }
    }

    return {
      type: 'persistent',
      messages,
      contactNotes,
      contactAttributes:
        contactAttributes &&
        (contactAttributes.tags !== undefined || contactAttributes.customValues !== undefined)
          ? contactAttributes
          : undefined,
      truncated,
    }
  }

  return {
    type: memoryType,
    messages,
    truncated,
  }
}

/**
 * Formats a loaded MemoryContext into a chronological turn list ready for model injection.
 * If contact notes or attributes exist, prepends an informative system context turn.
 */
export function formatMemoryForPrompt(memory: MemoryContext): ConversationTurnMessage[] {
  const result: ConversationTurnMessage[] = []

  const contextLines: string[] = []
  if (memory.contactNotes && memory.contactNotes.trim()) {
    const sanitizedNotes = sanitizeUntrustedInput(memory.contactNotes.trim())
    contextLines.push(`Notes: ${sanitizedNotes}`)
  }

  if (memory.contactAttributes) {
    const { tags, customValues } = memory.contactAttributes as {
      tags?: unknown
      customValues?: unknown
    }
    if (Array.isArray(tags) && tags.length > 0) {
      contextLines.push(`Tags: ${tags.join(', ')}`)
    } else if (tags && typeof tags === 'object' && Object.keys(tags).length > 0) {
      contextLines.push(`Tags: ${JSON.stringify(tags)}`)
    }

    if (
      customValues &&
      typeof customValues === 'object' &&
      Object.keys(customValues).length > 0
    ) {
      contextLines.push(`Custom Attributes: ${JSON.stringify(customValues)}`)
    }
  }

  if (contextLines.length > 0) {
    result.push({
      role: 'system',
      content: `[Known Contact Context]\n${contextLines.join('\n')}`,
    })
  }

  if (memory.messages && memory.messages.length > 0) {
    result.push(...memory.messages)
  }

  return result
}
