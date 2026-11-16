import { describe, expect, it, vi } from 'vitest';

const mockFlow = {
  id: 'flow-123',
  account_id: 'acc-1',
  user_id: 'usr-1',
  name: 'Support Flow',
  trigger_type: 'keyword',
  trigger_config: { keywords: ['help'] },
  created_at: '2026-11-14T10:00:00Z',
  updated_at: '2026-11-14T10:00:00Z',
};

const mockNodes = [
  {
    id: 'node-1',
    flow_id: 'flow-123',
    node_key: 'start',
    node_type: 'start',
    config: { next_node_key: 'node-2' },
    position_x: 0,
    position_y: 0,
    created_at: '2026-11-14T10:00:00Z',
  },
  {
    id: 'node-2',
    flow_id: 'flow-123',
    node_key: 'node-2',
    node_type: 'send_message',
    config: { text: 'Hello, how can we help?', next_node_key: '' },
    position_x: 200,
    position_y: 100,
    created_at: '2026-11-14T10:00:00Z',
  },
];

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'usr-1',
    role: 'agent',
    supabase: {
      from: (table: string) => {
        if (table === 'flows') {
          return {
            select: () => ({
              eq: (col: string, val: string) => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: val === 'flow-123' ? mockFlow : null,
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'flow_nodes') {
          return {
            select: () => ({
              eq: () => ({
                order: () => Promise.resolve({ data: mockNodes, error: null }),
              }),
            }),
          };
        }
        return {};
      },
    },
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 500,
  }),
}));

import { POST } from './route';

interface MigrateResponse {
  status: number;
  body: {
    ok?: boolean;
    error?: string;
    typebot?: { version?: string; name?: string };
    stats?: { groupCount?: number; blockCount?: number };
  };
}

describe('POST /api/typebot/migrate', () => {
  it('converts an existing flowId into a validated Typebot v6 object', async () => {
    const req = new Request('http://localhost/api/typebot/migrate', {
      method: 'POST',
      body: JSON.stringify({ flowId: 'flow-123' }),
    });

    const res = (await POST(req)) as unknown as MigrateResponse;
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.typebot?.version).toBe('6');
    expect(res.body.typebot?.name).toBe('Support Flow');
    expect(res.body.stats?.groupCount).toBe(1);
    expect(res.body.stats?.blockCount).toBe(1);
  });

  it('rejects nonexistent flow with 404', async () => {
    const req = new Request('http://localhost/api/typebot/migrate', {
      method: 'POST',
      body: JSON.stringify({ flowId: 'flow-nonexistent' }),
    });

    const res = (await POST(req)) as unknown as MigrateResponse;
    expect(res.status).toBe(404);
  });

  it('rejects cross-tenant payload with 403', async () => {
    const req = new Request('http://localhost/api/typebot/migrate', {
      method: 'POST',
      body: JSON.stringify({
        flow: { ...mockFlow, account_id: 'other-tenant' },
        nodes: mockNodes,
      }),
    });

    const res = (await POST(req)) as unknown as MigrateResponse;
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('Cross-tenant migration forbidden');
  });
});
