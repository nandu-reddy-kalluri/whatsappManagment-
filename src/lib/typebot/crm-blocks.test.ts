/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeCrmBlock } from './crm-blocks';
import * as tagEvents from '@/lib/contacts/tag-events';
import * as tagWrite from '@/lib/contacts/tag-write';
import * as handoffStateMachine from '@/lib/inbox/handoff-state-machine';

vi.mock('@/lib/contacts/tag-events', () => ({
  addContactTagAndDispatch: vi.fn().mockResolvedValue({ added: true, dispatched: true }),
}));

vi.mock('@/lib/contacts/tag-write', () => ({
  removeContactTag: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/lib/inbox/handoff-state-machine', () => ({
  transitionConversationState: vi.fn().mockResolvedValue({
    success: true,
    previousState: 'ai_active',
    currentState: 'waiting_for_human',
    aiAutoreplyDisabled: true,
  }),
}));

describe('Typebot Native CRM Blocks & Handoff Integration', () => {
  const accountId = 'acc-test-123';
  const contactId = 'ct-test-456';
  const conversationId = 'cv-test-789';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('executes add_tag with resolved tagId', async () => {
    const mockDb = {
      from: vi.fn(),
    };

    const result = await executeCrmBlock({
      db: mockDb as any,
      accountId,
      contactId,
      conversationId,
      block: {
        id: 'b-add-tag',
        type: 'add_tag',
        options: { tagId: 'tag-vip-1' },
      },
      variables: {},
    });

    expect(result.success).toBe(true);
    expect(tagEvents.addContactTagAndDispatch).toHaveBeenCalledWith({
      db: mockDb,
      accountId,
      contactId,
      tagId: 'tag-vip-1',
      context: { conversation_id: conversationId },
    });
  });

  it('executes remove_tag with tagId', async () => {
    const mockDb = {
      from: vi.fn(),
    };

    const result = await executeCrmBlock({
      db: mockDb as any,
      accountId,
      contactId,
      conversationId,
      block: {
        id: 'b-remove-tag',
        type: 'remove_tag',
        options: { tagId: 'tag-old-1' },
      },
      variables: {},
    });

    expect(result.success).toBe(true);
    expect(tagWrite.removeContactTag).toHaveBeenCalledWith(mockDb, {
      accountId,
      contactId,
      tagId: 'tag-old-1',
    });
  });

  it('executes update_contact to update contact standard field with variable interpolation', async () => {
    const mockUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    });

    const mockDb = {
      from: vi.fn().mockReturnValue({
        update: mockUpdate,
      }),
    };

    const result = await executeCrmBlock({
      db: mockDb as any,
      accountId,
      contactId,
      conversationId,
      block: {
        id: 'b-update-email',
        type: 'update_contact',
        options: {
          field: 'email',
          value: '{{customer_name}}@example.com',
        },
      },
      variables: { customer_name: 'alice' },
    });

    expect(result.success).toBe(true);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'alice@example.com',
      }),
    );
  });

  it('executes handoff to trigger human handoff in Unified Inbox and return handoffTriggered', async () => {
    const mockDb = { from: vi.fn() };

    const result = await executeCrmBlock({
      db: mockDb as any,
      accountId,
      contactId,
      conversationId,
      block: {
        id: 'b-handoff',
        type: 'handoff',
        options: {
          note: 'Customer wants a live sales agent for deal {{deal_id}}',
          assignToAgentId: 'usr-agent-9',
        },
      },
      variables: { deal_id: 'DEAL-999' },
      typebotName: 'Sales Bot',
    });

    expect(result.success).toBe(true);
    expect(result.handoffTriggered).toBe(true);
    expect(handoffStateMachine.transitionConversationState).toHaveBeenCalledWith({
      supabase: mockDb,
      accountId,
      conversationId,
      targetState: 'waiting_for_human',
      actorType: 'bot',
      actorName: 'Sales Bot',
      assignedAgentId: 'usr-agent-9',
      reason: 'Customer wants a live sales agent for deal DEAL-999',
    });
  });
});
