import { describe, it, expect, vi, beforeEach } from 'vitest';
import { dispatchTelegramOutbound, formatMarkdownForTelegram } from './dispatcher';
import * as api from './api';

describe('Plan 07-02 QA Suite: Telegram HTML Edge Cases & Multiline Formatting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Complex Markdown to HTML Transpilation Edge Cases', () => {
    it('handles nested formatting and multiple paragraphs correctly', () => {
      const input =
        '# Order Confirmation\n\n' +
        'Thank you for your purchase of **Item #1234**.\n' +
        'We sent details to `support@example.com`.\n\n' +
        'Need help? Check [FAQ](https://example.com/faq) or reply ~~CANCEL~~.';

      const html = formatMarkdownForTelegram(input);

      expect(html).toContain('<b>Order Confirmation</b>');
      expect(html).toContain('<b>Item #1234</b>');
      expect(html).toContain('<code>support@example.com</code>');
      expect(html).toContain('<a href="https://example.com/faq">FAQ</a>');
      expect(html).toContain('<s>CANCEL</s>');
    });

    it('handles unclosed tags gracefully without crashing', () => {
      const input = 'This has **unclosed bold and *unclosed italic';
      const html = formatMarkdownForTelegram(input);
      expect(typeof html).toBe('string');
    });
  });

  describe('HTML Parse Fallback Recovery', () => {
    it('automatically recovers and delivers as unformatted text if Telegram rejects entities', async () => {
      vi.spyOn(api, 'sendChatAction').mockResolvedValue(true);
      const mockSendMessage = vi.spyOn(api, 'sendMessage')
        .mockRejectedValueOnce(new api.TelegramApiError("Bad Request: can't parse entities in message text", 400))
        .mockResolvedValueOnce({
          message_id: 999,
          date: 1700000000,
          chat: { id: 555, type: 'private' },
        });

      const res = await dispatchTelegramOutbound('token-123', {
        chatId: 555,
        text: 'Message with <bad> <tags> that fail Telegram parsing',
      });

      expect(mockSendMessage).toHaveBeenCalledTimes(2);
      expect(res.chunksDelivered).toBe(1);
      expect(res.messageIds).toEqual([999]);
    });
  });
});

