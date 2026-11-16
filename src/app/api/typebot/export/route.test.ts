import { describe, expect, it, vi } from 'vitest';

const mockFlow = {
  id: 'flow-123',
  account_id: 'acc-1',
  user_id: 'usr-1',
  name: 'Sales Inbound',
  trigger_type: 'keyword',
  trigger_config: { keywords: ['buy'] },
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
    config: { text: 'Thanks for reaching out!', next_node_key: '' },
    position_x: 200,
    position_y: 100,
    created_at: '2026-11-14T10:00:00Z',
  },
];

vi.mock('next/server', () => ({
  NextResponse: class MockNextResponse {
    body: unknown;
    init?: { status?: number; headers?: Record<string, string> };
    status: number;
    headers: Record<string, string>;

    constructor(body: unknown, init?: { status?: number; headers?: Record<string, string> }) {
      this.body = body;
      this.init = init;
      this.status = init?.status ?? 200;
      this.headers = init?.headers ?? {};
    }

    static json(body: unknown, init?: { status?: number }) {
      return {
        body,
        status: init?.status ?? 200,
      };
    }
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

import { GET } from './route';

interface JsonResponse {
  status: number;
  body: {
    ok?: boolean;
    error?: string;
    filename?: string;
    typebot?: { name?: string };
  };
}

describe('GET /api/typebot/export', () => {
  it('exports flow metadata as Typebot v6 json payload', async () => {
    const req = new Request('http://localhost/api/typebot/export?flowId=flow-123', {
      method: 'GET',
    });

    const res = (await GET(req)) as unknown as JsonResponse;
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.typebot?.name).toBe('Sales Inbound');
    expect(res.body.filename).toContain('sales_inbound.typebot.json');
  });

  it('handles download parameter with attachment headers', async () => {
    const req = new Request('http://localhost/api/typebot/export?flowId=flow-123&download=true', {
      method: 'GET',
    });

    const res = (await GET(req)) as unknown as { status: number; headers: Record<string, string>; body: string };
    expect(res.status).toBe(200);
    expect(res.headers['Content-Disposition']).toContain('attachment; filename=');
    const parsed = JSON.parse(res.body);
    expect(parsed.version).toBe('6');
  });

  it('rejects missing flowId with 400', async () => {
    const req = new Request('http://localhost/api/typebot/export', {
      method: 'GET',
    });

    const res = (await GET(req)) as unknown as JsonResponse;
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Missing required query parameter');
  });
});
