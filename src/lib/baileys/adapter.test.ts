import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  resolveBaileysContactAndConversation,
  processBaileysInboundMessage,
  buildBaileysRuntimeInput,
} from './adapter';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/ai/runtime/engine', () => ({
  executeCentralAgentRuntime: vi.fn().mockResolvedValue({
    replyText: 'Baileys AI response',
  }),
}));

vi.mock('./auth', () => ({
  claimBaileysInboundLease: vi.fn(),
  completeBaileysInboundLease: vi.fn().mockResolvedValue(true),
  failBaileysInboundLease: vi.fn().mockResolvedValue(true),
}));

import { claimBaileysInboundLease, completeBaileysInboundLease } from './auth';
import { executeCentralAgentRuntime } from '@/lib/ai/runtime/engine';

describe('Baileys Inbound Adapter & Central Runtime Router (BAIL-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds valid Central Agent Runtime input with baileys channel', () => {
    const input = buildBaileysRuntimeInput(
      {
        messageId: 'msg-1',
        senderJid: '15551234567@s.whatsapp.net',
        senderPhone: '+15551234567',
        pushName: 'Alice',
        messageType: 'text',
        text: 'What are your store hours?',
        timestamp: Date.now(),
        fromMe: false,
      },
      'acc-1',
      'conv-1',
      'contact-1'
    );

    expect(input.channel).toBe('baileys');
    expect(input.incomingMessage).toBe('What are your store hours?');
    expect(input.accountId).toBe('acc-1');
  });

  it('resolves existing contact and conversation with channel baileys', async () => {
    const mockDb = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                or: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { id: 'contact-existing' },
                    error: null,
                  }),
                }),
              }),
            }),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { id: 'conv-existing', status: 'open' },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const result = await resolveBaileysContactAndConversation(mockDb, 'acc-1', {
      messageId: 'msg-1',
      senderJid: '15551234567@s.whatsapp.net',
      senderPhone: '+15551234567',
      messageType: 'text',
      timestamp: Date.now(),
      fromMe: false,
    });

    expect(result.contactId).toBe('contact-existing');
    expect(result.conversationId).toBe('conv-existing');
  });

  it('ignores self-sent messages (fromMe: true)', async () => {
    const mockDb = {} as SupabaseClient;
    const res = await processBaileysInboundMessage({
      db: mockDb,
      accountId: 'acc-1',
      payload: {
        messageId: 'msg-self',
        senderJid: 'me@s.whatsapp.net',
        senderPhone: '+12345',
        messageType: 'text',
        timestamp: Date.now(),
        fromMe: true, // from me!
      },
    });

    expect(res.processed).toBe(false);
    expect(claimBaileysInboundLease).not.toHaveBeenCalled();
  });

  it('detects and suppresses duplicate in-flight messages', async () => {
    vi.mocked(claimBaileysInboundLease).mockResolvedValue({
      claimed: false, // duplicate
      status: 'COMPLETED',
      fencingToken: 1,
      attemptCount: 1,
    });

    const res = await processBaileysInboundMessage({
      db: {} as SupabaseClient,
      accountId: 'acc-1',
      payload: {
        messageId: 'dup-1',
        senderJid: '15551234567@s.whatsapp.net',
        senderPhone: '+15551234567',
        messageType: 'text',
        timestamp: Date.now(),
        fromMe: false,
      },
    });

    expect(res.processed).toBe(false);
    expect(res.duplicate).toBe(true);
    expect(executeCentralAgentRuntime).not.toHaveBeenCalled();
  });

  it('skips AI execution when conversation has human operator handoff lock', async () => {
    vi.mocked(claimBaileysInboundLease).mockResolvedValue({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 1,
      attemptCount: 1,
    });

    const mockDb = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                or: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { id: 'c-1' },
                    error: null,
                  }),
                }),
              }),
            }),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { id: 'conv-1', status: 'open' },
                      error: null,
                    }),
                  }),
                }),
                // for handoff check
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { status: 'open', ai_autoreply_disabled: true }, // AI DISABLED!
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'messages') {
          return {
            insert: vi.fn().mockResolvedValue({ error: null }),
          };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const res = await processBaileysInboundMessage({
      db: mockDb,
      accountId: 'acc-1',
      payload: {
        messageId: 'm-handoff',
        senderJid: '15551234567@s.whatsapp.net',
        senderPhone: '+15551234567',
        messageType: 'text',
        text: 'Operator, please help me',
        timestamp: Date.now(),
        fromMe: false,
      },
    });

    expect(res.processed).toBe(true);
    expect(executeCentralAgentRuntime).not.toHaveBeenCalled();
    expect(completeBaileysInboundLease).toHaveBeenCalledWith(mockDb, 'acc-1', 'm-handoff', 1);
  });

  it('invokes Central Agent Runtime and sends reply when AI is active', async () => {
    vi.mocked(claimBaileysInboundLease).mockResolvedValue({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 1,
      attemptCount: 1,
    });

    const mockDb = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'contacts') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                or: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'c-1' }, error: null }),
                }),
              }),
            }),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === 'conversations') {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'conv-1', status: 'open' }, error: null }),
                  }),
                }),
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { status: 'open', ai_autoreply_disabled: false }, // AI ACTIVE!
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'messages') {
          return {
            insert: vi.fn().mockResolvedValue({ error: null }),
          };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const mockSendReply = vi.fn().mockResolvedValue(undefined);

    const res = await processBaileysInboundMessage({
      db: mockDb,
      accountId: 'acc-1',
      payload: {
        messageId: 'm-ai',
        senderJid: '15551234567@s.whatsapp.net',
        senderPhone: '+15551234567',
        messageType: 'text',
        text: 'What are your products?',
        timestamp: Date.now(),
        fromMe: false,
      },
      onSendReply: mockSendReply,
    });

    expect(res.processed).toBe(true);
    expect(res.replyText).toBe('Baileys AI response');
    expect(mockSendReply).toHaveBeenCalledWith('Baileys AI response');
    expect(completeBaileysInboundLease).toHaveBeenCalledWith(mockDb, 'acc-1', 'm-ai', 1);
  });
});

