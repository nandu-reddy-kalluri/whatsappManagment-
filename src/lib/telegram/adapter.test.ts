import { describe, it, expect, vi } from 'vitest';
import {
  normalizeTelegramUpdate,
  resolveTelegramContactAndConversation,
  buildTelegramRuntimeInput,
} from './adapter';
import type { TelegramUpdate } from './types';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Telegram Inbound Normalizer & Mapper (TG-02)', () => {
  describe('normalizeTelegramUpdate', () => {
    it('normalizes standard text message update', () => {
      const update: TelegramUpdate = {
        update_id: 1001,
        message: {
          message_id: 501,
          date: 1700000000,
          chat: { id: 123456, type: 'private', first_name: 'John' },
          from: { id: 123456, is_bot: false, first_name: 'John', last_name: 'Doe', username: 'johndoe' },
          text: 'Hello bot, can you assist me?',
        },
      };

      const normalized = normalizeTelegramUpdate(update);
      expect(normalized).not.toBeNull();
      expect(normalized?.updateId).toBe(1001);
      expect(normalized?.messageId).toBe(501);
      expect(normalized?.chatId).toBe(123456);
      expect(normalized?.messageType).toBe('text');
      expect(normalized?.text).toBe('Hello bot, can you assist me?');
      expect(normalized?.sender.username).toBe('johndoe');
    });

    it('normalizes photo message selecting largest resolution', () => {
      const update: TelegramUpdate = {
        update_id: 1002,
        message: {
          message_id: 502,
          date: 1700000000,
          chat: { id: 123456, type: 'private' },
          from: { id: 123456, is_bot: false, first_name: 'Alice' },
          caption: 'Check this image',
          photo: [
            { file_id: 'thumb_1', file_unique_id: 'u1', width: 100, height: 100, file_size: 1000 },
            { file_id: 'large_2', file_unique_id: 'u2', width: 800, height: 800, file_size: 50000 },
          ],
        },
      };

      const normalized = normalizeTelegramUpdate(update);
      expect(normalized?.messageType).toBe('photo');
      expect(normalized?.fileId).toBe('large_2');
      expect(normalized?.caption).toBe('Check this image');
      expect(normalized?.text).toBe('Check this image');
    });

    it('normalizes voice note update', () => {
      const update: TelegramUpdate = {
        update_id: 1003,
        message: {
          message_id: 503,
          date: 1700000000,
          chat: { id: 123456, type: 'private' },
          from: { id: 123456, is_bot: false, first_name: 'Bob' },
          voice: { file_id: 'voice_file_123', file_unique_id: 'v1', duration: 12, mime_type: 'audio/ogg' },
        },
      };

      const normalized = normalizeTelegramUpdate(update);
      expect(normalized?.messageType).toBe('voice');
      expect(normalized?.fileId).toBe('voice_file_123');
      expect(normalized?.mimeType).toBe('audio/ogg');
    });

    it('normalizes inline button callback query', () => {
      const update: TelegramUpdate = {
        update_id: 1004,
        callback_query: {
          id: 'cb_999',
          from: { id: 123456, is_bot: false, first_name: 'Charlie' },
          message: {
            message_id: 500,
            date: 1700000000,
            chat: { id: 123456, type: 'private' },
          },
          data: 'action_view_order',
        },
      };

      const normalized = normalizeTelegramUpdate(update);
      expect(normalized?.messageType).toBe('callback');
      expect(normalized?.callbackData).toBe('action_view_order');
      expect(normalized?.text).toBe('action_view_order');
    });

    it('returns null for empty or invalid update', () => {
      expect(normalizeTelegramUpdate({} as TelegramUpdate)).toBeNull();
    });
  });

  describe('resolveTelegramContactAndConversation', () => {
    it('creates new contact and conversation when not existing', async () => {
      const mockSelectContact = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      });

      const mockInsertContact = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: 'contact-new-1' }, error: null }),
        }),
      });

      const mockSelectConv = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      });

      const mockInsertConv = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: 'conv-new-1' }, error: null }),
        }),
      });

      const mockSupabase = {
        from: vi.fn().mockImplementation((table: string) => {
          if (table === 'contacts') {
            return { select: mockSelectContact, insert: mockInsertContact };
          }
          if (table === 'conversations') {
            return { select: mockSelectConv, insert: mockInsertConv };
          }
          return {};
        }),
      } as unknown as SupabaseClient;

      const payload = {
        updateId: 1,
        messageId: 1,
        chatId: 9999,
        sender: { id: 9999, is_bot: false, first_name: 'David', username: 'dav' },
        messageType: 'text' as const,
        text: 'Hi',
        timestamp: 1700000000000,
      };

      const res = await resolveTelegramContactAndConversation(mockSupabase, 'acc-1', payload);

      expect(res.contactId).toBe('contact-new-1');
      expect(res.conversationId).toBe('conv-new-1');
      expect(res.created).toBe(true);

      expect(mockInsertContact).toHaveBeenCalledWith(
        expect.objectContaining({
          account_id: 'acc-1',
          name: 'David',
          telegram_user_id: 9999,
          telegram_username: 'dav',
        })
      );

      expect(mockInsertConv).toHaveBeenCalledWith(
        expect.objectContaining({
          account_id: 'acc-1',
          channel: 'telegram',
          contact_id: 'contact-new-1',
        })
      );
    });
  });

  describe('buildTelegramRuntimeInput', () => {
    it('creates standard runtime execution input from telegram payload', () => {
      const payload = {
        updateId: 101,
        messageId: 55,
        chatId: 1234,
        sender: { id: 1234, is_bot: false, first_name: 'Eve' },
        messageType: 'text' as const,
        text: 'What is your refund policy?',
        timestamp: 1700000000000,
      };

      const input = buildTelegramRuntimeInput(payload, 'acc-1', 'conv-1', 'contact-1');
      expect(input.accountId).toBe('acc-1');
      expect(input.conversationId).toBe('conv-1');
      expect(input.contactId).toBe('contact-1');
      expect(input.channel).toBe('telegram');
      expect(input.incomingMessage).toBe('What is your refund policy?');
    });
  });
});
