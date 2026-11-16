import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  insertedFlow: null as Record<string, unknown> | null,
  insertedNodes: [] as Array<Record<string, unknown>>,
}));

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
    accountId: 'acc-tenant-1',
    userId: 'usr-1',
    role: 'agent',
    supabase: {
      from: (table: string) => {
        if (table === 'flows') {
          return {
            insert: (data: Record<string, unknown>) => ({
              select: () => ({
                single: async () => {
                  h.insertedFlow = { id: 'new-flow-uuid', ...data };
                  return { data: h.insertedFlow, error: null };
                },
              }),
            }),
          };
        }
        if (table === 'flow_nodes') {
          return {
            insert: async (rows: Array<Record<string, unknown>>) => {
              h.insertedNodes = rows;
              return { error: null };
            },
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

interface ImportResponse {
  status: number;
  body: {
    ok?: boolean;
    error?: string;
    flow?: { name?: string; account_id?: string };
    nodeCount?: number;
  };
}

describe('POST /api/typebot/import', () => {
  beforeEach(() => {
    h.insertedFlow = null;
    h.insertedNodes = [];
  });

  const validDoc = {
    version: '6',
    id: 'tb-test',
    name: 'Imported WhatsApp Bot',
    events: [
      {
        id: 'start-ev',
        type: 'start',
        outgoingEdgeId: 'ed-1',
        graphCoordinates: { x: 0, y: 0 },
      },
    ],
    groups: [
      {
        id: 'grp-1',
        title: 'Greeting',
        graphCoordinates: { x: 100, y: 100 },
        blocks: [
          {
            id: 'blk-1',
            type: 'text',
            content: { richText: [{ type: 'p', children: [{ text: 'Hello!' }] }] },
          },
        ],
      },
    ],
    edges: [
      {
        id: 'ed-1',
        from: { eventId: 'start-ev' },
        to: { groupId: 'grp-1' },
      },
    ],
    variables: [],
    theme: {},
    settings: {},
  };

  it('imports valid Typebot v6 json and creates WACRM flow + nodes', async () => {
    const req = new Request('http://localhost/api/typebot/import', {
      method: 'POST',
      body: JSON.stringify(validDoc),
    });

    const res = (await POST(req)) as unknown as ImportResponse;
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.flow?.name).toBe('Imported WhatsApp Bot');
    expect(res.body.flow?.account_id).toBe('acc-tenant-1');
    expect(res.body.nodeCount).toBeGreaterThan(0);
    expect(h.insertedNodes.length).toBeGreaterThan(0);
  });

  it('rejects invalid schema with 422', async () => {
    const req = new Request('http://localhost/api/typebot/import', {
      method: 'POST',
      body: JSON.stringify({ invalid: 'data' }),
    });

    const res = (await POST(req)) as unknown as ImportResponse;
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Invalid Typebot v6 schema');
  });
});
