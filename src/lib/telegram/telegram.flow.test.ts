import { describe, it, expect, vi, beforeEach } from 'vitest';
import { normalizeTelegramUpdate } from './adapter';
import type { TelegramUpdate } from './types';
import * as telegramApi from './api';

describe('Telegram Flow Parity & Interactive Keyboards Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('normalizeTelegramUpdate with callback queries', () => {
    it('correctly extracts callback_data and callbackQueryId for interactive buttons', () => {
      const update: TelegramUpdate = {
        update_id: 12345,
        callback_query: {
          id: 'cb_query_999',
          from: {
            id: 112233,
            is_bot: false,
            first_name: 'John',
            username: 'johndoe',
          },
          data: 'btn_support_ticket',
          message: {
            message_id: 777,
            chat: { id: 112233, type: 'private' },
            date: 1700000000,
          },
        },
      };

      const normalized = normalizeTelegramUpdate(update);
      expect(normalized).not.toBeNull();
      expect(normalized?.messageType).toBe('callback');
      expect(normalized?.callbackData).toBe('btn_support_ticket');
      expect(normalized?.callbackQueryId).toBe('cb_query_999');
      expect(normalized?.chatId).toBe(112233);
      expect(normalized?.sender.first_name).toBe('John');
    });
  });

  describe('Telegram API Helpers', () => {
    it('calls answerCallbackQuery with correct parameters', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: async () => ({ ok: true, result: true }),
      });

      const result = await telegramApi.answerCallbackQuery(
        'test_token',
        'cb_123',
        'Button clicked!',
        false,
        { customFetch: mockFetch as unknown as typeof fetch }
      );
      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.telegram.org/bottest_token/answerCallbackQuery',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            callback_query_id: 'cb_123',
            text: 'Button clicked!',
            show_alert: false,
          }),
        })
      );
    });

    it('sets bot commands via setMyCommands', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: async () => ({ ok: true, result: true }),
      });

      const commands = [
        { command: 'start', description: 'Start' },
        { command: 'menu', description: 'Menu' },
      ];
      const result = await telegramApi.setMyCommands(
        'test_token',
        commands,
        { customFetch: mockFetch as unknown as typeof fetch }
      );
      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.telegram.org/bottest_token/setMyCommands',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ commands }),
        })
      );
    });

    it('sends photo via sendPhoto', async () => {
      const mockMsg = {
        message_id: 456,
        date: 1700000000,
        chat: { id: 123, type: 'private' as const },
      };
      const mockFetch = vi.fn().mockResolvedValue({
        json: async () => ({ ok: true, result: mockMsg }),
      });

      const result = await telegramApi.sendPhoto(
        'test_token',
        123,
        'https://example.com/image.png',
        'Check this out',
        { customFetch: mockFetch as unknown as typeof fetch }
      );
      expect(result).toEqual(mockMsg);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.telegram.org/bottest_token/sendPhoto',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            chat_id: 123,
            photo: 'https://example.com/image.png',
            caption: 'Check this out',
          }),
        })
      );
    });
  });

  describe('Outbound Flow Senders with Telegram Channel', () => {
    it('dispatches interactive buttons as Telegram inline keyboard', async () => {
      const mockSendMessage = vi.spyOn(telegramApi, 'sendMessage').mockResolvedValue({
        message_id: 888,
        date: 1700000000,
        chat: { id: 112233, type: 'private' },
      });

      // Import real meta-send functions
      const { engineSendInteractiveButtons } = await import('@/lib/flows/meta-send');

      // Setup fake Supabase DB
      const insertedMessages: Record<string, unknown>[] = [];
      const mockDb = {
        from: (table: string) => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  if (table === 'conversations') return { data: { id: 'conv-tg-1', channel: 'telegram' }, error: null };
                  if (table === 'contacts') return { data: { id: 'contact-tg-1', telegram_user_id: 112233 }, error: null };
                  if (table === 'telegram_config') return { data: { bot_token: 'test_bot_token', status: 'connected' }, error: null };
                  return { data: null, error: null };
                },
                single: async () => {
                  if (table === 'conversations') return { data: { id: 'conv-tg-1', channel: 'telegram' }, error: null };
                  if (table === 'telegram_config') return { data: { bot_token: 'test_bot_token', status: 'connected' }, error: null };
                  return { data: null, error: null };
                },
              }),
              maybeSingle: async () => {
                if (table === 'conversations') return { data: { id: 'conv-tg-1', channel: 'telegram' }, error: null };
                if (table === 'telegram_config') return { data: { bot_token: 'test_bot_token', status: 'connected' }, error: null };
                return { data: null, error: null };
              },
            }),
          }),
          insert: async (row: Record<string, unknown>) => {
            insertedMessages.push(row);
            return { error: null };
          },
          update: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
        }),
      };

      const adminClient = await import('@/lib/flows/admin-client');
      vi.spyOn(adminClient, 'supabaseAdmin').mockReturnValue(mockDb as unknown as ReturnType<typeof adminClient.supabaseAdmin>);

      const result = await engineSendInteractiveButtons({
        accountId: 'acc-1',
        userId: 'u-1',
        conversationId: 'conv-tg-1',
        contactId: 'contact-tg-1',
        bodyText: 'Please select an option below:',
        headerText: 'Main Menu',
        footerText: 'Powered by WACRM',
        buttons: [
          { id: 'btn_sales', title: 'Sales Inquiries' },
          { id: 'btn_support', title: 'Tech Support' },
        ],
      });

      expect(result.whatsapp_message_id).toBe('tg_888');
      expect(mockSendMessage).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          chatId: 112233,
          text: expect.stringContaining('Please select an option below:'),
          inlineKeyboard: [
            [{ text: 'Sales Inquiries', callbackData: 'btn_sales' }],
            [{ text: 'Tech Support', callbackData: 'btn_support' }],
          ],
        })
      );
      expect(insertedMessages.length).toBe(1);
      expect(insertedMessages[0].content_type).toBe('interactive');
    });

    it('dispatches text message to Telegram chat when channel is telegram', async () => {
      const mockSendMessage = vi.spyOn(telegramApi, 'sendMessage').mockResolvedValue({
        message_id: 889,
        date: 1700000000,
        chat: { id: 112233, type: 'private' },
      });

      const { engineSendText } = await import('@/lib/flows/meta-send');

      const insertedMessages: Record<string, unknown>[] = [];
      const mockDb = {
        from: (table: string) => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  if (table === 'conversations') return { data: { id: 'conv-tg-1', channel: 'telegram' }, error: null };
                  if (table === 'contacts') return { data: { id: 'contact-tg-1', telegram_user_id: 112233 }, error: null };
                  if (table === 'telegram_config') return { data: { bot_token: 'test_bot_token', status: 'connected' }, error: null };
                  return { data: null, error: null };
                },
              }),
              maybeSingle: async () => {
                if (table === 'conversations') return { data: { id: 'conv-tg-1', channel: 'telegram' }, error: null };
                if (table === 'telegram_config') return { data: { bot_token: 'test_bot_token', status: 'connected' }, error: null };
                return { data: null, error: null };
              },
            }),
          }),
          insert: async (row: Record<string, unknown>) => {
            insertedMessages.push(row);
            return { error: null };
          },
          update: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
        }),
      };

      const adminClient = await import('@/lib/flows/admin-client');
      vi.spyOn(adminClient, 'supabaseAdmin').mockReturnValue(mockDb as unknown as ReturnType<typeof adminClient.supabaseAdmin>);

      const result = await engineSendText({
        accountId: 'acc-1',
        userId: 'u-1',
        conversationId: 'conv-tg-1',
        contactId: 'contact-tg-1',
        text: 'Welcome to our store! How can we assist you?',
      });

      expect(result.whatsapp_message_id).toBe('tg_889');
      expect(mockSendMessage).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          chatId: 112233,
          text: 'Welcome to our store! How can we assist you?',
        })
      );
      expect(insertedMessages.length).toBe(1);
      expect(insertedMessages[0].content_type).toBe('text');
    });
  });
});
