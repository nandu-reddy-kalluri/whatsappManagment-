/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { dispatchInboundToTypebot } from './ingress';
import { clearInMemorySessionStore } from './session';
import * as outbound from './outbound';
import type { TypebotV6 } from './types';

vi.mock('./outbound', () => ({
  sendTypebotTurnOutput: vi.fn().mockResolvedValue({
    sentMessageIds: ['wamid.out.1'],
    lastPromptMessageId: 'wamid.out.1',
  }),
}));

describe('Typebot Ingress Webhook Dispatcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearInMemorySessionStore();
  });

  const testTypebot: TypebotV6 = {
    version: '6',
    id: 'tb-ingress-1',
    name: 'Ingress Bot',
    events: [{ id: 'ev-start', type: 'start', graphCoordinates: { x: 0, y: 0 } }],
    variables: [],
    theme: {},
    settings: {},
    groups: [
      {
        id: 'g1',
        title: 'Start',
        graphCoordinates: { x: 0, y: 0 },
        blocks: [
          {
            id: 'b1',
            type: 'text',
            content: { plainText: 'Hello from Typebot Ingress!' },
          },
        ],
      },
    ],
    edges: [],
  };

  it('ignores duplicate inbound message with same meta_message_id (idempotency)', async () => {
    // Setup active session with lastInboundMessageId
    const mockDb = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: 'sess-dup-1',
            account_id: 'acc-1',
            typebot_id: 'tb-ingress-1',
            contact_id: 'ct-1',
            conversation_id: 'cv-1',
            channel: 'whatsapp',
            runtime_mode: 'in_process',
            status: 'waiting_input',
            last_inbound_message_id: 'wamid.incoming.123',
            variables: {},
            visited_edge_ids: [],
            step_count: 1,
            expires_at: new Date(Date.now() + 3600000).toISOString(),
          },
          error: null,
        }),
      }),
    };

    const result = await dispatchInboundToTypebot(
      {
        accountId: 'acc-1',
        userId: 'usr-1',
        contactId: 'ct-1',
        conversationId: 'cv-1',
        channel: 'whatsapp',
        message: {
          kind: 'text',
          text: 'Hello again',
          meta_message_id: 'wamid.incoming.123', // Same message ID
        },
      },
      mockDb as any,
    );

    expect(result.consumed).toBe(true);
    expect(result.outcome).toBe('duplicate_ignored');
    expect(outbound.sendTypebotTurnOutput).not.toHaveBeenCalled();
  });

  it('returns no_match when no active session and no matching keyword flow exists', async () => {
    const mockDb = {
      from: vi.fn((table: string) => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
    };

    const result = await dispatchInboundToTypebot(
      {
        accountId: 'acc-1',
        userId: 'usr-1',
        contactId: 'ct-1',
        conversationId: 'cv-1',
        channel: 'whatsapp',
        message: {
          kind: 'text',
          text: 'Random unrecognized message',
          meta_message_id: 'wamid.new.1',
        },
      },
      mockDb as any,
    );

    expect(result.consumed).toBe(false);
    expect(result.outcome).toBe('no_match');
  });

  it('starts a new session when inbound message matches a Typebot keyword flow', async () => {
    const mockFlow = {
      id: 'flow-tb-1',
      account_id: 'acc-1',
      status: 'active',
      trigger_type: 'keyword',
      trigger_config: {
        is_typebot: true,
        keywords: ['order', 'track'],
        typebot: testTypebot,
      },
    };

    const mockDb = {
      from: vi.fn((table: string) => {
        if (table === 'typebot_sessions') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            insert: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: {
                id: 'sess-new-1',
                account_id: 'acc-1',
                typebot_id: 'tb-ingress-1',
                contact_id: 'ct-1',
                conversation_id: 'cv-1',
                status: 'active',
                variables: {},
                visited_edge_ids: [],
                step_count: 0,
                expires_at: new Date(Date.now() + 3600000).toISOString(),
              },
              error: null,
            }),
            update: vi.fn().mockReturnThis(),
          };
        }
        if (table === 'flows') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockImplementation(function (this: any, col: string, val: string) {
              if (col === 'status') {
                return Promise.resolve({ data: [mockFlow], error: null });
              }
              return this;
            }),
            maybeSingle: vi.fn().mockResolvedValue({ data: mockFlow, error: null }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }),
    };

    const result = await dispatchInboundToTypebot(
      {
        accountId: 'acc-1',
        userId: 'usr-1',
        contactId: 'ct-1',
        conversationId: 'cv-1',
        channel: 'whatsapp',
        message: {
          kind: 'text',
          text: 'I want to track my shipment',
          meta_message_id: 'wamid.track.1',
        },
      },
      mockDb as any,
    );

    expect(result.consumed).toBe(true);
    expect(result.outcome).toBe('started');
    expect(outbound.sendTypebotTurnOutput).toHaveBeenCalled();
  });
});
