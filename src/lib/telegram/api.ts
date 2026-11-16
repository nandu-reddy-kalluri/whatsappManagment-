/**
 * Official Telegram Bot API Client
 * Phase 7 — Telegram Bot Integration (TG-01, TG-03)
 */

import type {
  TelegramUser,
  TelegramMessage,
  TelegramOutboundOptions,
  TelegramApiResponse,
  TelegramBotCommand,
} from './types';
import { logger } from '@/lib/logger';

export const TELEGRAM_API_BASE = 'https://api.telegram.org';

export class TelegramApiError extends Error {
  readonly errorCode?: number;
  readonly retryAfter?: number;

  constructor(message: string, errorCode?: number, retryAfter?: number) {
    super(message);
    this.name = 'TelegramApiError';
    this.errorCode = errorCode;
    this.retryAfter = retryAfter;
  }
}

interface RequestTelegramOptions {
  customFetch?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Executes a call to the Telegram Bot API.
 */
export async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
  opts: RequestTelegramOptions = {}
): Promise<T> {
  const customFetch = opts.customFetch || fetch;
  const timeoutMs = opts.timeoutMs || 15000;

  if (!botToken) {
    throw new TelegramApiError('Missing required Telegram botToken');
  }

  const endpoint = `${TELEGRAM_API_BASE}/bot${botToken}/${method}`;

  const res = await customFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const data = (await res.json()) as TelegramApiResponse<T>;

  if (!data.ok) {
    const errorMsg = data.description || `Telegram API error (code ${data.error_code || res.status})`;
    logger.warn('Telegram Bot API call failed', {
      method,
      errorCode: data.error_code,
      description: data.description,
      retryAfter: data.parameters?.retry_after,
    });

    throw new TelegramApiError(errorMsg, data.error_code, data.parameters?.retry_after);
  }

  return data.result as T;
}

/**
 * Returns basic information about the bot in form of a User object.
 */
export async function getMe(botToken: string, opts?: RequestTelegramOptions): Promise<TelegramUser> {
  return callTelegramApi<TelegramUser>(botToken, 'getMe', undefined, opts);
}

/**
 * Specifies a URL and receive incoming updates via an outgoing webhook.
 */
export async function setWebhook(
  botToken: string,
  webhookUrl: string,
  secretToken: string,
  opts?: RequestTelegramOptions
): Promise<boolean> {
  return callTelegramApi<boolean>(
    botToken,
    'setWebhook',
    {
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: false,
    },
    opts
  );
}

/**
 * Removes webhook integration if you decide to switch back to getUpdates.
 */
export async function deleteWebhook(botToken: string, opts?: RequestTelegramOptions): Promise<boolean> {
  return callTelegramApi<boolean>(botToken, 'deleteWebhook', { drop_pending_updates: false }, opts);
}

/**
 * Gets current webhook status.
 */
export async function getWebhookInfo(
  botToken: string,
  opts?: RequestTelegramOptions
): Promise<{ url: string; has_custom_certificate: boolean; pending_update_count: number; last_error_message?: string }> {
  return callTelegramApi(botToken, 'getWebhookInfo', undefined, opts);
}

/**
 * Sends a text message to a Telegram chat.
 */
export async function sendMessage(
  botToken: string,
  options: TelegramOutboundOptions,
  opts?: RequestTelegramOptions
): Promise<TelegramMessage> {
  const body: Record<string, unknown> = {
    chat_id: options.chatId,
    text: options.text,
  };

  if (options.parseMode) {
    body.parse_mode = options.parseMode;
  }
  if (options.replyToMessageId) {
    body.reply_to_message_id = options.replyToMessageId;
  }
  if (options.inlineKeyboard && options.inlineKeyboard.length > 0) {
    body.reply_markup = {
      inline_keyboard: options.inlineKeyboard.map((row) =>
        row.map((btn) => ({
          text: btn.text,
          callback_data: btn.callbackData,
          url: btn.url,
        }))
      ),
    };
  }

  return callTelegramApi<TelegramMessage>(botToken, 'sendMessage', body, opts);
}

/**
 * Sends typing or upload status to a Telegram chat.
 */
export async function sendChatAction(
  botToken: string,
  chatId: number | string,
  action: 'typing' | 'upload_photo' | 'record_voice' | 'upload_voice' | 'upload_document' = 'typing',
  opts?: RequestTelegramOptions
): Promise<boolean> {
  return callTelegramApi<boolean>(botToken, 'sendChatAction', { chat_id: chatId, action }, opts);
}

/**
 * Answers an incoming callback query to dismiss the loading spinner on Telegram clients.
 */
export async function answerCallbackQuery(
  botToken: string,
  callbackQueryId: string,
  text?: string,
  showAlert = false,
  opts?: RequestTelegramOptions
): Promise<boolean> {
  return callTelegramApi<boolean>(
    botToken,
    'answerCallbackQuery',
    {
      callback_query_id: callbackQueryId,
      text,
      show_alert: showAlert,
    },
    opts
  );
}

/**
 * Sets the list of the bot's commands for the Telegram menu button.
 */
export async function setMyCommands(
  botToken: string,
  commands: TelegramBotCommand[],
  opts?: RequestTelegramOptions
): Promise<boolean> {
  return callTelegramApi<boolean>(
    botToken,
    'setMyCommands',
    { commands },
    opts
  );
}

/**
 * Gets the current list of the bot's commands.
 */
export async function getMyCommands(
  botToken: string,
  opts?: RequestTelegramOptions
): Promise<TelegramBotCommand[]> {
  return callTelegramApi<TelegramBotCommand[]>(botToken, 'getMyCommands', undefined, opts);
}

/**
 * Sends a photo to a Telegram chat.
 */
export async function sendPhoto(
  botToken: string,
  chatId: number | string,
  photoUrl: string,
  caption?: string,
  opts?: RequestTelegramOptions
): Promise<TelegramMessage> {
  return callTelegramApi<TelegramMessage>(
    botToken,
    'sendPhoto',
    {
      chat_id: chatId,
      photo: photoUrl,
      caption,
    },
    opts
  );
}

/**
 * Sends a general document/file to a Telegram chat.
 */
export async function sendDocument(
  botToken: string,
  chatId: number | string,
  documentUrl: string,
  caption?: string,
  opts?: RequestTelegramOptions
): Promise<TelegramMessage> {
  return callTelegramApi<TelegramMessage>(
    botToken,
    'sendDocument',
    {
      chat_id: chatId,
      document: documentUrl,
      caption,
    },
    opts
  );
}


