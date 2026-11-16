import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './route';

const afterCallbacks: Array<Promise<unknown>> = [];

vi.mock('next/server', () => ({
  after: (cb: () => void | Promise<void>) => {
    afterCallbacks.push(Promise.resolve().then(() => cb()));
  },
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => data,
    }),
  },
}));

vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: vi.fn(),
}));

vi.mock('@/lib/telegram/config', () => ({
  claimTelegramInboundLease: vi.fn(),
  completeTelegramInboundLease: vi.fn(),
  failTelegramInboundLease: vi.fn(),
}));

vi.mock('@/lib/telegram/adapter', () => ({
  normalizeTelegramUpdate: vi.fn(),
  resolveTelegramContactAndConversation: vi.fn(),
  buildTelegramRuntimeInput: vi.fn(),
}));

vi.mock('@/lib/telegram/api', () => ({
  sendMessage: vi.fn(),
  sendChatAction: vi.fn(),
  answerCallbackQuery: vi.fn(),
}));

vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: vi.fn().mockResolvedValue({ consumed: false }),
}));

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/ai/runtime/engine', () => ({
  executeCentralAgentRuntime: vi.fn().mockResolvedValue({ replyText: 'Test AI response' }),
}));

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn().mockReturnValue('decrypted-bot-token'),
}));

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { claimTelegramInboundLease } from '@/lib/telegram/config';
import { normalizeTelegramUpdate, resolveTelegramContactAndConversation } from '@/lib/telegram/adapter';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Telegram Inbound Webhook Endpoint (POST /api/telegram/webhook)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    afterCallbacks.length = 0;
  });

  it('rejects requests missing secret token header with 401', async () => {
    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {},
      body: JSON.stringify({ update_id: 1 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toContain('Missing secret token');
  });

  it('rejects unauthorized or unknown secret token header with 401', async () => {
    const mockSelect = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    });

    vi.mocked(supabaseAdmin).mockReturnValue({
      from: vi.fn().mockReturnValue({ select: mockSelect }),
    } as unknown as SupabaseClient);

    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'x-telegram-bot-api-secret-token': 'invalid-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ update_id: 1 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('returns 200 duplicate when update is already claimed', async () => {
    const mockConfig = {
      id: 'cfg-1',
      account_id: 'acc-1',
      bot_token: 'enc-token',
      secret_token: 'valid-secret',
      status: 'connected',
    };

    const mockSelect = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: mockConfig, error: null }),
        }),
      }),
    });

    vi.mocked(supabaseAdmin).mockReturnValue({
      from: vi.fn().mockReturnValue({ select: mockSelect }),
    } as unknown as SupabaseClient);

    vi.mocked(normalizeTelegramUpdate).mockReturnValue({
      updateId: 9999,
      messageId: 1,
      chatId: 123,
      sender: { id: 123, is_bot: false, first_name: 'Bob' },
      messageType: 'text',
      text: 'Hello again',
      timestamp: Date.now(),
    });

    vi.mocked(claimTelegramInboundLease).mockResolvedValue({
      claimed: false, // Duplicate!
      status: 'COMPLETED',
      fencingToken: 1,
      attemptCount: 1,
    });

    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'x-telegram-bot-api-secret-token': 'valid-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ update_id: 9999 }),
    });

    const res = await POST(req);
    await Promise.all(afterCallbacks);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.duplicate).toBe(true);
  });

  it('claims lease and acknowledges valid update with 200 OK', async () => {
    const mockConfig = {
      id: 'cfg-1',
      account_id: 'acc-1',
      bot_token: 'enc-token',
      secret_token: 'valid-secret',
      status: 'connected',
    };

    const mockFrom = vi.fn().mockImplementation((table: string) => {
      if (table === 'telegram_config') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: mockConfig, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { status: 'open', ai_autoreply_disabled: false, assigned_agent_id: null },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 1, data: [], error: null }),
            }),
          }),
        };
      }
      return {};
    });

    vi.mocked(supabaseAdmin).mockReturnValue({
      from: mockFrom,
    } as unknown as SupabaseClient);

    vi.mocked(normalizeTelegramUpdate).mockReturnValue({
      updateId: 10001,
      messageId: 77,
      chatId: 123,
      sender: { id: 123, is_bot: false, first_name: 'Alice' },
      messageType: 'text',
      text: 'Tell me about product features',
      timestamp: Date.now(),
    });

    vi.mocked(claimTelegramInboundLease).mockResolvedValue({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 1,
      attemptCount: 1,
    });

    vi.mocked(resolveTelegramContactAndConversation).mockResolvedValue({
      contactId: 'contact-1',
      conversationId: 'conv-1',
      created: false,
    });

    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'x-telegram-bot-api-secret-token': 'valid-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ update_id: 10001 }),
    });

    const res = await POST(req);
    await Promise.all(afterCallbacks);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
  });

  it('routes to visual flow and skips AI when flow consumes the message', async () => {
    const { dispatchInboundToFlows } = await import('@/lib/flows/engine');
    const { executeCentralAgentRuntime } = await import('@/lib/ai/runtime/engine');
    vi.mocked(dispatchInboundToFlows).mockResolvedValueOnce({
      consumed: true,
      flow_run_id: 'flow-run-123',
      outcome: 'advanced',
    });

    const mockConfig = {
      id: 'cfg-1',
      account_id: 'acc-1',
      bot_token: 'enc-token',
      secret_token: 'valid-secret',
      status: 'connected',
    };

    const mockFrom = vi.fn().mockImplementation((table: string) => {
      if (table === 'telegram_config') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: mockConfig, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { status: 'open', ai_autoreply_disabled: false, assigned_agent_id: null },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 1, data: [], error: null }),
            }),
          }),
        };
      }
      return {};
    });

    vi.mocked(supabaseAdmin).mockReturnValue({
      from: mockFrom,
    } as unknown as SupabaseClient);

    vi.mocked(normalizeTelegramUpdate).mockReturnValue({
      updateId: 10002,
      messageId: 78,
      chatId: 123,
      sender: { id: 123, is_bot: false, first_name: 'Bob' },
      messageType: 'text',
      text: '/menu',
      timestamp: Date.now(),
    });

    vi.mocked(claimTelegramInboundLease).mockResolvedValue({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 1,
      attemptCount: 1,
    });

    vi.mocked(resolveTelegramContactAndConversation).mockResolvedValue({
      contactId: 'contact-2',
      conversationId: 'conv-2',
      created: false,
    });

    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'x-telegram-bot-api-secret-token': 'valid-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ update_id: 10002 }),
    });

    const res = await POST(req);
    await Promise.all(afterCallbacks);
    expect(res.status).toBe(200);
    expect(dispatchInboundToFlows).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        contactId: 'contact-2',
        conversationId: 'conv-2',
        message: expect.objectContaining({ kind: 'text', text: '/menu' }),
      })
    );
    // AI runtime must NOT be called when flow consumed the message
    expect(executeCentralAgentRuntime).not.toHaveBeenCalled();
  });

  it('answers callback query and dispatches interactive_reply on button click', async () => {
    const { answerCallbackQuery } = await import('@/lib/telegram/api');
    const { dispatchInboundToFlows } = await import('@/lib/flows/engine');

    const mockConfig = {
      id: 'cfg-1',
      account_id: 'acc-1',
      bot_token: 'enc-token',
      secret_token: 'valid-secret',
      status: 'connected',
    };

    const mockFrom = vi.fn().mockImplementation((table: string) => {
      if (table === 'telegram_config') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: mockConfig, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { status: 'open', ai_autoreply_disabled: false, assigned_agent_id: null },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 1, data: [], error: null }),
            }),
          }),
        };
      }
      return {};
    });

    vi.mocked(supabaseAdmin).mockReturnValue({
      from: mockFrom,
    } as unknown as SupabaseClient);

    vi.mocked(normalizeTelegramUpdate).mockReturnValue({
      updateId: 10003,
      messageId: 79,
      chatId: 123,
      sender: { id: 123, is_bot: false, first_name: 'Charlie' },
      messageType: 'callback',
      callbackData: 'opt_billing',
      callbackQueryId: 'cb_query_123',
      text: 'Billing Option',
      timestamp: Date.now(),
    });

    vi.mocked(claimTelegramInboundLease).mockResolvedValue({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 1,
      attemptCount: 1,
    });

    vi.mocked(resolveTelegramContactAndConversation).mockResolvedValue({
      contactId: 'contact-3',
      conversationId: 'conv-3',
      created: false,
    });

    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'x-telegram-bot-api-secret-token': 'valid-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ update_id: 10003 }),
    });

    const res = await POST(req);
    await Promise.all(afterCallbacks);
    expect(res.status).toBe(200);
    expect(answerCallbackQuery).toHaveBeenCalledWith('decrypted-bot-token', 'cb_query_123');
    expect(dispatchInboundToFlows).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          kind: 'interactive_reply',
          reply_id: 'opt_billing',
        }),
      })
    );
  });

  it('triggers human operator handoff when /agent command is received', async () => {
    const { sendMessage } = await import('@/lib/telegram/api');
    const mockUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });

    const mockConfig = {
      id: 'cfg-1',
      account_id: 'acc-1',
      bot_token: 'enc-token',
      secret_token: 'valid-secret',
      status: 'connected',
    };

    const mockFrom = vi.fn().mockImplementation((table: string) => {
      if (table === 'telegram_config') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: mockConfig, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'conversations') {
        return {
          update: mockUpdate,
        };
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      return {};
    });

    vi.mocked(supabaseAdmin).mockReturnValue({
      from: mockFrom,
    } as unknown as SupabaseClient);

    vi.mocked(normalizeTelegramUpdate).mockReturnValue({
      updateId: 10004,
      messageId: 80,
      chatId: 123,
      sender: { id: 123, is_bot: false, first_name: 'Dave' },
      messageType: 'text',
      text: '/agent',
      timestamp: Date.now(),
    });

    vi.mocked(claimTelegramInboundLease).mockResolvedValue({
      claimed: true,
      status: 'PROCESSING',
      fencingToken: 1,
      attemptCount: 1,
    });

    vi.mocked(resolveTelegramContactAndConversation).mockResolvedValue({
      contactId: 'contact-4',
      conversationId: 'conv-4',
      created: false,
    });

    const req = new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'x-telegram-bot-api-secret-token': 'valid-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ update_id: 10004 }),
    });

    const res = await POST(req);
    await Promise.all(afterCallbacks);
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        ai_autoreply_disabled: true,
        status: 'open',
      })
    );
    expect(sendMessage).toHaveBeenCalledWith(
      'decrypted-bot-token',
      expect.objectContaining({
        chatId: 123,
        text: expect.stringContaining('human team member has been notified'),
      })
    );
  });
});
