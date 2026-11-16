import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET } from './route';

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

vi.mock('@/lib/crm/timeline', () => ({
  getContactTimeline: vi.fn().mockResolvedValue({
    events: [
      {
        id: 'evt-1',
        event_type: 'handoff_requested',
        created_at: '2026-11-10T12:00:00Z',
      },
    ],
    total: 1,
    hasMore: false,
  }),
}));

import { getContactTimeline } from '@/lib/crm/timeline';

describe('GET /api/contacts/[id]/timeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches timeline events for contact', async () => {
    const req = new Request('http://localhost/api/contacts/c-123/timeline?limit=20');
    const params = Promise.resolve({ id: 'c-123' });

    const res = await GET(req, { params });
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.events).toHaveLength(1);
    expect(getContactTimeline).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        contactId: 'c-123',
        limit: 20,
        offset: 0,
      })
    );
  });
});

