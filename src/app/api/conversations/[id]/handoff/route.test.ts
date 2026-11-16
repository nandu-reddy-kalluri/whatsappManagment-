import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './route';

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn().mockResolvedValue({
    supabase: {},
    accountId: 'acc-1',
    userId: 'user-1',
  }),
  toErrorResponse: vi.fn((err: unknown) => ({
    status: 500,
    json: async () => ({ error: err instanceof Error ? err.message : String(err) }),
  })),
}));

vi.mock('@/lib/inbox/handoff-state-machine', () => ({
  transitionConversationState: vi.fn(),
}));

import { transitionConversationState } from '@/lib/inbox/handoff-state-machine';

describe('POST /api/conversations/[id]/handoff', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects missing targetState with 400', async () => {
    const req = new Request('http://localhost/api/conversations/conv-1/handoff', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    const params = Promise.resolve({ id: 'conv-1' });

    const res = await POST(req, { params });
    expect(res.status).toBe(400);
  });

  it('executes valid state transition', async () => {
    vi.mocked(transitionConversationState).mockResolvedValue({
      success: true,
      previousState: 'waiting_for_human',
      currentState: 'human_active',
      aiAutoreplyDisabled: true,
      assignedAgentId: 'user-1',
    });

    const req = new Request('http://localhost/api/conversations/conv-1/handoff', {
      method: 'POST',
      body: JSON.stringify({
        targetState: 'human_active',
        reason: 'Agent Alice claimed conversation',
      }),
    });
    const params = Promise.resolve({ id: 'conv-1' });

    const res = await POST(req, { params });
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.success).toBe(true);
    expect(json.currentState).toBe('human_active');
    expect(transitionConversationState).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        conversationId: 'conv-1',
        targetState: 'human_active',
        actorId: 'user-1',
      })
    );
  });
});

