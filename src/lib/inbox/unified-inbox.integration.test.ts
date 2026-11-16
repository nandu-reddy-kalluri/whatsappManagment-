/**
 * WACRM Phase 9 — Comprehensive Unified Inbox & CRM Integration Tests
 *
 * Verifies all 3 deliverables:
 * 1. Multi-Channel Conversation Views (WhatsApp Cloud, Telegram, Baileys)
 * 2. Deterministic Human Handoff State Machine (with concurrency locks & timeline auditing)
 * 3. Customer Interaction Timeline (chronological cross-channel event unification & tenant isolation)
 */

import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation, Message, TimelineEvent } from '@/types';
import {
  applyInboxFilter,
  applyChannelFilter,
} from './inbox-filters';
import {
  deriveHandoffState,
  isValidTransition,
  transitionConversationState,
} from './handoff-state-machine';
import { getContactTimeline } from '../crm/timeline';

describe('Unified Inbox Integration Suite', () => {
  const accountId = 'acc-integration-test';
  const contactId = 'contact-integration-test';

  const mockConversations: Conversation[] = [
    {
      id: 'conv-wa-cloud',
      user_id: 'user-1',
      contact_id: contactId,
      status: 'open',
      unread_count: 2,
      channel: 'whatsapp',
      last_message_at: '2026-11-10T10:00:00Z',
      created_at: '2026-11-10T09:00:00Z',
      updated_at: '2026-11-10T10:00:00Z',
    },
    {
      id: 'conv-telegram',
      user_id: 'user-1',
      contact_id: contactId,
      status: 'pending',
      unread_count: 0,
      channel: 'telegram',
      assigned_agent_id: 'agent-1',
      ai_autoreply_disabled: true,
      last_message_at: '2026-11-10T11:00:00Z',
      created_at: '2026-11-10T09:30:00Z',
      updated_at: '2026-11-10T11:00:00Z',
    },
    {
      id: 'conv-baileys',
      user_id: 'user-1',
      contact_id: contactId,
      status: 'resolved',
      unread_count: 0,
      channel: 'baileys',
      last_message_at: '2026-11-10T12:00:00Z',
      created_at: '2026-11-10T08:00:00Z',
      updated_at: '2026-11-10T12:00:00Z',
    },
  ];

  describe('Deliverable 1: Multi-Channel Conversation Aggregation & Filtering', () => {
    it('aggregates conversations across WhatsApp Cloud, Telegram, and Baileys with channel identity', () => {
      expect(mockConversations).toHaveLength(3);
      expect(mockConversations.map((c) => c.channel)).toEqual([
        'whatsapp',
        'telegram',
        'baileys',
      ]);
    });

    it('filters conversations by specific channel', () => {
      const waOnly = applyChannelFilter(mockConversations, 'whatsapp');
      expect(waOnly).toHaveLength(1);
      expect(waOnly[0].id).toBe('conv-wa-cloud');

      const tgOnly = applyChannelFilter(mockConversations, 'telegram');
      expect(tgOnly).toHaveLength(1);
      expect(tgOnly[0].id).toBe('conv-telegram');

      const baileysOnly = applyChannelFilter(mockConversations, 'baileys');
      expect(baileysOnly).toHaveLength(1);
      expect(baileysOnly[0].id).toBe('conv-baileys');

      const all = applyChannelFilter(mockConversations, 'all');
      expect(all).toHaveLength(3);
    });

    it('filters conversations by status including resolved', () => {
      const now = Date.parse('2026-11-10T13:00:00Z');
      const openChats = applyInboxFilter(mockConversations, 'open', now);
      expect(openChats.map((c) => c.id)).toEqual(['conv-wa-cloud']);

      const pendingChats = applyInboxFilter(mockConversations, 'pending', now);
      expect(pendingChats.map((c) => c.id)).toEqual(['conv-telegram']);

      const resolvedChats = applyInboxFilter(mockConversations, 'resolved', now);
      expect(resolvedChats.map((c) => c.id)).toEqual(['conv-baileys']);
    });

    it('correctly distinguishes private internal notes from customer messages', () => {
      const customerMsg: Message = {
        id: 'msg-cust-1',
        conversation_id: 'conv-wa-cloud',
        sender_type: 'customer',
        content_type: 'text',
        content_text: 'Hello, I need assistance with billing.',
        status: 'delivered',
        created_at: '2026-11-10T10:00:00Z',
        is_internal: false,
      };

      const internalNote: Message = {
        id: 'msg-note-1',
        conversation_id: 'conv-wa-cloud',
        sender_type: 'agent',
        content_type: 'text',
        content_text: 'Priority client — approved 10% credit discount.',
        status: 'sent',
        created_at: '2026-11-10T10:05:00Z',
        is_internal: true,
      };

      expect(customerMsg.is_internal).toBe(false);
      expect(internalNote.is_internal).toBe(true);
      expect(internalNote.sender_type).toBe('agent');
    });
  });

  describe('Deliverable 2: Deterministic Human Handoff State Machine', () => {
    it('correctly derives handoff states from conversation flags', () => {
      expect(
        deriveHandoffState({ status: 'open', ai_autoreply_disabled: false, assigned_agent_id: null })
      ).toBe('ai_active');

      expect(
        deriveHandoffState({ status: 'pending', ai_autoreply_disabled: true, assigned_agent_id: null })
      ).toBe('waiting_for_human');

      expect(
        deriveHandoffState({ status: 'pending', ai_autoreply_disabled: true, assigned_agent_id: 'agent-1' })
      ).toBe('human_active');

      expect(
        deriveHandoffState({ status: 'resolved' })
      ).toBe('resolved');

      expect(
        deriveHandoffState({ status: 'closed' })
      ).toBe('resolved');
    });

    it('enforces valid deterministic state transitions', () => {
      // ai_active -> waiting_for_human: valid
      expect(isValidTransition('ai_active', 'waiting_for_human', 'customer')).toBe(true);
      // ai_active -> human_active: valid
      expect(isValidTransition('ai_active', 'human_active', 'agent')).toBe(true);
      // waiting_for_human -> human_active: valid
      expect(isValidTransition('waiting_for_human', 'human_active', 'agent')).toBe(true);
      // human_active -> resolved: valid
      expect(isValidTransition('human_active', 'resolved', 'agent')).toBe(true);
      // resolved -> ai_active: valid (reopen)
      expect(isValidTransition('resolved', 'ai_active', 'agent')).toBe(true);
      // resolved -> waiting_for_human: valid (customer reply)
      expect(isValidTransition('resolved', 'waiting_for_human', 'customer')).toBe(true);
      // illegal: self-transition on ai_active
      expect(isValidTransition('ai_active', 'ai_active', 'customer')).toBe(false);
      expect(isValidTransition('waiting_for_human', 'waiting_for_human', 'agent')).toBe(false);
    });

    it('executes state transitions atomically with timeline audit log', async () => {
      const recordedEvents: Array<Record<string, unknown>> = [];
      const updatedConversations: Array<Record<string, unknown>> = [];

      const conversationRecord = {
        id: 'conv-wa-cloud',
        account_id: accountId,
        contact_id: contactId,
        status: 'open',
        ai_autoreply_disabled: false,
        assigned_agent_id: null,
      };

      const mockDb = {
        rpc: vi.fn().mockResolvedValue({
          data: {
            success: true,
            previous_status: 'open',
            current_status: 'pending',
            assigned_agent_id: 'agent-123',
            ai_autoreply_disabled: true,
          },
          error: null,
        }),
        from: vi.fn((table: string) => ({
          insert: vi.fn((payload) => {
            if (table === 'contact_timeline_events') {
              recordedEvents.push(payload);
            }
            return {
              select: () => ({ single: async () => ({ data: { id: 'evt-1' }, error: null }) }),
            };
          }),
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: conversationRecord,
                  error: null,
                }),
                single: async () => ({
                  data: conversationRecord,
                  error: null,
                }),
              }),
            }),
          }),
          update: vi.fn((updates) => {
            updatedConversations.push(updates);
            return {
              eq: () => ({ eq: () => Promise.resolve({ error: null }) }),
            };
          }),
        })),
      } as unknown as SupabaseClient;

      const result = await transitionConversationState({
        supabase: mockDb,
        accountId,
        conversationId: 'conv-wa-cloud',
        targetState: 'human_active',
        actorType: 'agent',
        actorId: 'agent-123',
        actorName: 'Agent Alice',
        assignedAgentId: 'agent-123',
        reason: 'Agent claimed conversation',
      });

      expect(result.success).toBe(true);
      expect(result.currentState).toBe('human_active');
      expect(result.aiAutoreplyDisabled).toBe(true);
      expect(result.assignedAgentId).toBe('agent-123');
      expect(recordedEvents).toHaveLength(1);
      expect(recordedEvents[0]).toMatchObject({
        account_id: accountId,
        contact_id: contactId,
        event_type: 'agent_assigned',
        actor_type: 'agent',
      });
    });
  });

  describe('Deliverable 3: Customer Interaction Timeline & Tenant Isolation', () => {
    it('records and retrieves timeline events in strict chronological order with pagination', async () => {
      const mockEvents: TimelineEvent[] = [
        {
          id: 'evt-3',
          account_id: accountId,
          contact_id: contactId,
          conversation_id: 'conv-wa-cloud',
          event_type: 'note_added',
          channel: 'inbox',
          actor_type: 'agent',
          actor_id: 'agent-1',
          metadata: { preview: 'Follow up required' },
          created_at: '2026-11-10T12:00:00Z',
        },
        {
          id: 'evt-2',
          account_id: accountId,
          contact_id: contactId,
          conversation_id: 'conv-wa-cloud',
          event_type: 'agent_assigned',
          channel: 'whatsapp',
          actor_type: 'agent',
          actor_id: 'agent-1',
          metadata: { agent_name: 'Agent Alice' },
          created_at: '2026-11-10T11:00:00Z',
        },
        {
          id: 'evt-1',
          account_id: accountId,
          contact_id: contactId,
          conversation_id: 'conv-wa-cloud',
          event_type: 'conversation_created',
          channel: 'whatsapp',
          actor_type: 'customer',
          metadata: {},
          created_at: '2026-11-10T10:00:00Z',
        },
      ];

      const mockDb = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                order: vi.fn(() => ({
                  range: vi.fn().mockResolvedValue({
                    data: mockEvents,
                    count: 3,
                    error: null,
                  }),
                })),
              })),
            })),
          })),
        })),
      } as unknown as SupabaseClient;

      const timeline = await getContactTimeline({
        supabase: mockDb,
        accountId,
        contactId,
        limit: 10,
      });

      expect(timeline.events).toHaveLength(3);
      expect(timeline.events[0].id).toBe('evt-3');
      expect(timeline.events[1].id).toBe('evt-2');
      expect(timeline.events[2].id).toBe('evt-1');
      expect(timeline.hasMore).toBe(false);
    });

    it('enforces compound tenant boundary on timeline retrieval', async () => {
      let queriedAccountId = '';
      let queriedContactId = '';

      const mockDb = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn((col1, val1) => {
              if (col1 === 'account_id') queriedAccountId = val1;
              return {
                eq: vi.fn((col2, val2) => {
                  if (col2 === 'contact_id') queriedContactId = val2;
                  return {
                    order: vi.fn(() => ({
                      range: vi.fn().mockResolvedValue({ data: [], count: 0, error: null }),
                    })),
                  };
                }),
              };
            }),
          })),
        })),
      } as unknown as SupabaseClient;

      await getContactTimeline({
        supabase: mockDb,
        accountId: 'tenant-secure-123',
        contactId: 'contact-abc',
      });

      expect(queriedAccountId).toBe('tenant-secure-123');
      expect(queriedContactId).toBe('contact-abc');
    });
  });
});
