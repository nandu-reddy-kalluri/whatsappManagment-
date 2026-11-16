/**
 * Official Telegram Outbound Dispatcher, Markdown-to-HTML Translator & Retry Policies
 * Phase 7 — Telegram Bot Integration (Plan 07-02, TG-03)
 */

import { sendMessage, sendChatAction, TelegramApiError } from './api';
import type { TelegramOutboundOptions, TelegramInlineKeyboardButton } from './types';
import { logger } from '@/lib/logger';

export const TELEGRAM_MESSAGE_LIMIT = 4096;
export const MAX_RETRY_ATTEMPTS = 3;

export interface DispatchTelegramOptions {
  chatId: number | string;
  text: string;
  replyToMessageId?: number;
  inlineButtons?: TelegramInlineKeyboardButton[][];
  sendTyping?: boolean;
}

export interface DispatchTelegramResult {
  messageIds: number[];
  chunksDelivered: number;
}

/**
 * Escapes raw HTML control characters outside existing tag replacements.
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Normalizes standard GitHub / CommonMark markdown into Telegram-supported HTML.
 * Telegram supports: <b>, <i>, <s>, <u>, <code>, <pre>, <a href="...">
 */
export function formatMarkdownForTelegram(markdown: string): string {
  if (!markdown) return '';

  // 1. Extract and preserve code blocks
  const codeBlocks: string[] = [];
  let formatted = markdown.replace(/```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g, (_match, code) => {
    codeBlocks.push(code);
    return `@@@TG_CODE_BLOCK_${codeBlocks.length - 1}@@@`;
  });

  // 2. Extract and preserve inline code spans
  const inlineCodes: string[] = [];
  formatted = formatted.replace(/`([^`\n]+)`/g, (_match, code) => {
    inlineCodes.push(code);
    return `@@@TG_INLINE_CODE_${inlineCodes.length - 1}@@@`;
  });

  // 3. Escape HTML special characters in the prose
  formatted = escapeHtml(formatted);

  // 4. Translate links: [text](url) -> <a href="url">text</a>
  formatted = formatted.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2">$1</a>'
  );

  // 5. Translate headers: # Header -> <b>Header</b>
  formatted = formatted.replace(/^(?:#{1,6})\s+(.+)$/gm, '<b>$1</b>');

  // 6. Translate bold: **bold** or __bold__ -> <b>bold</b>
  formatted = formatted.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  formatted = formatted.replace(/__([^_]+)__/g, '<b>$1</b>');

  // 7. Translate strikethrough: ~~strike~~ -> <s>strike</s>
  formatted = formatted.replace(/~~([^~]+)~~/g, '<s>$1</s>');

  // 8. Translate italic: *italic* or _italic_ -> <i>italic</i>
  formatted = formatted.replace(/(?<![*\w])\*([^*]+)\*(?![*\w])/g, '<i>$1</i>');
  formatted = formatted.replace(/(?<![_\w])_([^_]+)_(?![_\w])/g, '<i>$1</i>');

  // 9. Restore inline code spans
  formatted = formatted.replace(/@@@TG_INLINE_CODE_(\d+)@@@/g, (_match, idx) => {
    const raw = inlineCodes[Number(idx)] || '';
    return `<code>${escapeHtml(raw)}</code>`;
  });

  // 10. Restore code blocks
  formatted = formatted.replace(/@@@TG_CODE_BLOCK_(\d+)@@@/g, (_match, idx) => {
    const raw = codeBlocks[Number(idx)] || '';
    return `<pre><code>${escapeHtml(raw.trim())}</code></pre>`;
  });

  return formatted;
}

/**
 * Splits text into sequential chunks within Telegram's 4,096-character limit,
 * respecting paragraph, sentence, and word boundaries.
 */
export function chunkTelegramMessage(text: string, limit = TELEGRAM_MESSAGE_LIMIT): string[] {
  if (!text || text.length <= limit) {
    return text ? [text] : [];
  }

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= limit) {
      chunks.push(remaining);
      break;
    }

    let splitIndex = remaining.lastIndexOf('\n\n', limit);
    if (splitIndex === -1 || splitIndex < limit * 0.4) {
      splitIndex = remaining.lastIndexOf('\n', limit);
    }
    if (splitIndex === -1 || splitIndex < limit * 0.4) {
      splitIndex = remaining.lastIndexOf('. ', limit);
      if (splitIndex !== -1) {
        splitIndex += 1; // include period
      }
    }
    if (splitIndex === -1 || splitIndex < limit * 0.4) {
      splitIndex = remaining.lastIndexOf(' ', limit);
    }
    if (splitIndex === -1) {
      splitIndex = limit;
    }

    const chunk = remaining.slice(0, splitIndex).trim();
    if (chunk.length > 0) {
      chunks.push(chunk);
    }
    remaining = remaining.slice(splitIndex).trim();
  }

  return chunks;
}

/**
 * Dispatches an outbound turn to Telegram with HTML formatting,
 * chunking, typing indicator, and exponential backoff on HTTP 429 rate limits.
 */
export async function dispatchTelegramOutbound(
  botToken: string,
  options: DispatchTelegramOptions,
  opts?: { customFetch?: typeof fetch; sleepFn?: (ms: number) => Promise<void> }
): Promise<DispatchTelegramResult> {
  const { chatId, text, replyToMessageId, inlineButtons, sendTyping = true } = options;
  const sleep = opts?.sleepFn || ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  if (!botToken) {
    throw new Error('Missing botToken for Telegram outbound dispatch');
  }
  if (!chatId) {
    throw new Error('Missing chatId for Telegram outbound dispatch');
  }
  if (!text || !text.trim()) {
    throw new Error('Missing text content for Telegram outbound dispatch');
  }

  // 1. Non-blocking typing indicator
  if (sendTyping) {
    try {
      await sendChatAction(botToken, chatId, 'typing', { customFetch: opts?.customFetch });
    } catch (err) {
      logger.warn('Failed to send Telegram typing action (non-blocking)', { error: String(err) });
    }
  }

  // 2. Format HTML and chunk
  const formattedHtml = formatMarkdownForTelegram(text);
  const chunks = chunkTelegramMessage(formattedHtml, TELEGRAM_MESSAGE_LIMIT);

  const messageIds: number[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const isFirstChunk = i === 0;
    const isLastChunk = i === chunks.length - 1;
    const chunkText = chunks[i];

    const outboundOptions: TelegramOutboundOptions = {
      chatId,
      text: chunkText,
      parseMode: 'HTML',
      replyToMessageId: isFirstChunk ? replyToMessageId : undefined,
      inlineKeyboard: isLastChunk ? inlineButtons : undefined,
    };

    let delivered = false;
    let attempts = 0;

    while (!delivered && attempts < MAX_RETRY_ATTEMPTS) {
      attempts++;
      try {
        const msg = await sendMessage(botToken, outboundOptions, { customFetch: opts?.customFetch });
        messageIds.push(msg.message_id);
        delivered = true;
      } catch (err) {
        if (err instanceof TelegramApiError && err.errorCode === 429) {
          const waitSeconds = err.retryAfter || 1;
          logger.warn(`Telegram rate limit (429) encountered. Backing off for ${waitSeconds}s`, {
            chatId,
            attempt: attempts,
          });
          await sleep(waitSeconds * 1000);
          continue;
        }

        // HTML parse fallback: If Telegram rejected due to malformed HTML tag, fallback to plain text
        if (err instanceof TelegramApiError && err.message.toLowerCase().includes('can\'t parse entities')) {
          logger.warn('Telegram HTML parse failed, falling back to unformatted text chunk', {
            chunkIndex: i,
          });
          const plainMsg = await sendMessage(
            botToken,
            { ...outboundOptions, text: chunkText.replace(/<[^>]*>/g, ''), parseMode: undefined },
            { customFetch: opts?.customFetch }
          );
          messageIds.push(plainMsg.message_id);
          delivered = true;
          break;
        }

        if (attempts >= MAX_RETRY_ATTEMPTS) {
          throw err;
        }
        await sleep(500 * attempts);
      }
    }
  }

  return {
    messageIds,
    chunksDelivered: messageIds.length,
  };
}
