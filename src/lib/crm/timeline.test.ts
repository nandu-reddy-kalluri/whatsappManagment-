import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getContactTimeline, recordTimelineEvent } from './timeline';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Customer Timeline Service (CRM-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches chronological timeline events with pagination and tenant isolation', async () => {
    const mockEvents = [
      {
        id: 'evt-1',
        account_id: 'acc-1',
        contact_id: 'contact-1',
        conversation_id: 'conv-1',
        event_type: 'handoff_requested',
        channel: 'whatsapp',
        actor_type: 'customer',
        metadata: { reason: 'Dispute' },
        created_at: '2026-11-10T12:00:00Z',
      },
    ];

    const mockRange = vi.fn().mockResolvedValue({
      data: mockEvents,
      count: 1,
      error: null,
    });

    const mockOrder = vi.fn().mockReturnValue({ range: mockRange });
    const mockEqContact = vi.fn().mockReturnValue({ order: mockOrder });
    const mockEqAccount = vi.fn().mockReturnValue({ eq: mockEqContact });

    const mockDb = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: mockEqAccount,
        }),
      }),
    } as unknown as SupabaseClient;

    const result = await getContactTimeline({
      supabase: mockDb,
      accountId: 'acc-1',
      contactId: 'contact-1',
      limit: 10,
      offset: 0,
    });

    expect(result.events).toHaveLength(1);
    expect(result.total).toBe(1);
    expect(result.hasMore).toBe(false);
    expect(mockEqAccount).toHaveBeenCalledWith('account_id', 'acc-1');
  });

  it('records timeline event in database with actor metadata', async () => {
    const mockEvent = {
      id: 'evt-2',
      account_id: 'acc-1',
      contact_id: 'contact-1',
      event_type: 'agent_assigned',
      actor_type: 'agent',
      created_at: new Date().toISOString(),
    };

    const mockDb = {
      from: vi.fn().mockReturnValue({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: mockEvent, error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const created = await recordTimelineEvent({
      supabase: mockDb,
      accountId: 'acc-1',
      contactId: 'contact-1',
      eventType: 'agent_assigned',
      actorType: 'agent',
      actorId: 'agent-1',
      actorName: 'Agent Alice',
      metadata: { reason: 'Claimed from triage' },
    });

    expect(created).not.toBeNull();
    expect(created?.event_type).toBe('agent_assigned');
  });
});

