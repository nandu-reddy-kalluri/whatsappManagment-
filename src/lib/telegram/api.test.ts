import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getMe,
  setWebhook,
  deleteWebhook,
  sendMessage,
  sendChatAction,
  TelegramApiError,
} from './api';

describe('Telegram Bot API Client (TG-01, TG-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getMe calls endpoint and returns bot user profile', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { id: 987654321, is_bot: true, first_name: 'Support Bot', username: 'support_bot' },
      }),
    });

    const res = await getMe('fake-bot-token', { customFetch: mockFetch as unknown as typeof fetch });
    expect(res.id).toBe(987654321);
    expect(res.username).toBe('support_bot');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.telegram.org/botfake-bot-token/getMe',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('setWebhook registers url and secret token with Telegram', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: true,
      }),
    });

    const success = await setWebhook(
      'fake-bot-token',
      'https://crm.example.com/api/telegram/webhook',
      'secret-12345',
      { customFetch: mockFetch as unknown as typeof fetch }
    );

    expect(success).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.telegram.org/botfake-bot-token/setWebhook',
      expect.objectContaining({
        body: JSON.stringify({
          url: 'https://crm.example.com/api/telegram/webhook',
          secret_token: 'secret-12345',
          allowed_updates: ['message', 'callback_query'],
          drop_pending_updates: false,
        }),
      })
    );
  });

  it('deleteWebhook unregisters outgoing webhook', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: true,
      }),
    });

    const success = await deleteWebhook('fake-bot-token', {
      customFetch: mockFetch as unknown as typeof fetch,
    });
    expect(success).toBe(true);
  });

  it('sendMessage delivers text and parses inline keyboard buttons', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { message_id: 888, date: 1700000000, chat: { id: 123 } },
      }),
    });

    const msg = await sendMessage(
      'fake-bot-token',
      {
        chatId: 123,
        text: 'Hello!',
        inlineKeyboard: [[{ text: 'Option A', callbackData: 'opt_a' }]],
      },
      { customFetch: mockFetch as unknown as typeof fetch }
    );

    expect(msg.message_id).toBe(888);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.telegram.org/botfake-bot-token/sendMessage',
      expect.objectContaining({
        body: expect.stringContaining('"inline_keyboard":[[{"text":"Option A","callback_data":"opt_a"}]]'),
      })
    );
  });

  it('sendChatAction sends typing action to chat', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: true,
      }),
    });

    const success = await sendChatAction('fake-bot-token', 123, 'typing', {
      customFetch: mockFetch as unknown as typeof fetch,
    });

    expect(success).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.telegram.org/botfake-bot-token/sendChatAction',
      expect.objectContaining({
        body: JSON.stringify({ chat_id: 123, action: 'typing' }),
      })
    );
  });

  it('throws TelegramApiError on rate limit with retry_after info', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({
        ok: false,
        error_code: 429,
        description: 'Too Many Requests: retry after 5',
        parameters: { retry_after: 5 },
      }),
    });

    await expect(
      sendMessage('fake-bot-token', { chatId: 123, text: 'Hi' }, {
        customFetch: mockFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow(TelegramApiError);
  });
});
