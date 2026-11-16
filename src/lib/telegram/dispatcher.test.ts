import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  formatMarkdownForTelegram,
  chunkTelegramMessage,
  dispatchTelegramOutbound,
  TELEGRAM_MESSAGE_LIMIT,
} from './dispatcher';
import * as api from './api';

describe('Telegram Outbound Dispatcher & HTML Formatter (TG-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('formatMarkdownForTelegram', () => {
    it('translates common markdown syntax to valid Telegram HTML', () => {
      const markdown = '**Bold Text** and *Italic Text* and ~~Strikethrough~~';
      const html = formatMarkdownForTelegram(markdown);
      expect(html).toBe('<b>Bold Text</b> and <i>Italic Text</i> and <s>Strikethrough</s>');
    });

    it('translates links and headers', () => {
      const markdown = '# Welcome Header\nVisit [Documentation](https://example.com/docs)';
      const html = formatMarkdownForTelegram(markdown);
      expect(html).toContain('<b>Welcome Header</b>');
      expect(html).toContain('<a href="https://example.com/docs">Documentation</a>');
    });

    it('preserves and escapes code blocks and inline code', () => {
      const markdown = 'Use `const x = 1 < 2;` in your code:\n```typescript\nfunction test() {\n  return 5 > 3;\n}\n```';
      const html = formatMarkdownForTelegram(markdown);
      expect(html).toContain('<code>const x = 1 &lt; 2;</code>');
      expect(html).toContain('<pre><code>function test() {\n  return 5 &gt; 3;\n}</code></pre>');
    });

    it('escapes loose HTML tags in user text while preserving generated tags', () => {
      const userText = 'Check <this> and & that';
      const html = formatMarkdownForTelegram(userText);
      expect(html).toBe('Check &lt;this&gt; and &amp; that');
    });
  });

  describe('chunkTelegramMessage', () => {
    it('returns single chunk for messages within limit', () => {
      const text = 'Short message';
      const chunks = chunkTelegramMessage(text);
      expect(chunks).toEqual(['Short message']);
    });

    it('splits message exceeding limit at sentence boundaries', () => {
      const sentence1 = 'A'.repeat(3000) + '. ';
      const sentence2 = 'B'.repeat(1500);
      const fullText = sentence1 + sentence2;

      const chunks = chunkTelegramMessage(fullText, TELEGRAM_MESSAGE_LIMIT);
      expect(chunks.length).toBe(2);
      expect(chunks[0].endsWith('.')).toBe(true);
      expect(chunks[1].startsWith('B')).toBe(true);
    });
  });

  describe('dispatchTelegramOutbound', () => {
    it('dispatches outbound message and sends typing indicator', async () => {
      const mockSendMessage = vi.spyOn(api, 'sendMessage').mockResolvedValue({
        message_id: 101,
        date: 1700000000,
        chat: { id: 12345, type: 'private' },
      });
      const mockSendChatAction = vi.spyOn(api, 'sendChatAction').mockResolvedValue(true);

      const res = await dispatchTelegramOutbound('token-123', {
        chatId: 12345,
        text: 'Hello from AI Agent!',
        sendTyping: true,
      });

      expect(mockSendChatAction).toHaveBeenCalledWith('token-123', 12345, 'typing', expect.any(Object));
      expect(mockSendMessage).toHaveBeenCalledWith('token-123', expect.objectContaining({
        chatId: 12345,
        text: 'Hello from AI Agent!',
        parseMode: 'HTML',
      }), expect.any(Object));
      expect(res.chunksDelivered).toBe(1);
      expect(res.messageIds).toEqual([101]);
    });

    it('retries on HTTP 429 rate limit backoff', async () => {
      const mockSendMessage = vi.spyOn(api, 'sendMessage')
        .mockRejectedValueOnce(new api.TelegramApiError('Too Many Requests', 429, 1))
        .mockResolvedValueOnce({
          message_id: 102,
          date: 1700000000,
          chat: { id: 12345, type: 'private' },
        });

      const mockSleep = vi.fn().mockResolvedValue(undefined);

      const res = await dispatchTelegramOutbound(
        'token-123',
        { chatId: 12345, text: 'Rate limited message' },
        { sleepFn: mockSleep }
      );

      expect(mockSleep).toHaveBeenCalledWith(1000);
      expect(mockSendMessage).toHaveBeenCalledTimes(2);
      expect(res.chunksDelivered).toBe(1);
      expect(res.messageIds).toEqual([102]);
    });
  });
});

