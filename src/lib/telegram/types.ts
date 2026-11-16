/**
 * Telegram Bot API Type Definitions
 * Phase 7 — Telegram Bot Integration (TG-01, TG-02, TG-03)
 */

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramVoice {
  file_id: string;
  file_unique_id: string;
  duration: number;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramAudio {
  file_id: string;
  file_unique_id: string;
  duration: number;
  performer?: string;
  title?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramDocument {
  file_id: string;
  file_unique_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramLocation {
  longitude: number;
  latitude: number;
}

export interface TelegramContact {
  phone_number: string;
  first_name: string;
  last_name?: string;
  user_id?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  voice?: TelegramVoice;
  audio?: TelegramAudio;
  document?: TelegramDocument;
  location?: TelegramLocation;
  contact?: TelegramContact;
  reply_to_message?: TelegramMessage;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramConfig {
  id: string;
  accountId: string;
  botToken: string;
  botUsername?: string;
  botId?: number;
  secretToken: string;
  status: 'connected' | 'disconnected' | 'error';
  webhookUrl?: string;
  lastError?: string;
  connectedAt?: string;
}

export type TelegramMessageType =
  | 'text'
  | 'photo'
  | 'voice'
  | 'audio'
  | 'document'
  | 'location'
  | 'contact'
  | 'callback';

export interface TelegramInboundPayload {
  updateId: number;
  messageId: number;
  chatId: number;
  sender: TelegramUser;
  messageType: TelegramMessageType;
  text?: string;
  caption?: string;
  callbackData?: string;
  callbackQueryId?: string;
  fileId?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  location?: TelegramLocation;
  timestamp: number;
}

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export interface TelegramInlineKeyboardButton {
  text: string;
  callbackData?: string;
  url?: string;
}

export interface TelegramOutboundOptions {
  chatId: number | string;
  text: string;
  parseMode?: 'HTML' | 'MarkdownV2';
  replyToMessageId?: number;
  inlineKeyboard?: TelegramInlineKeyboardButton[][];
}

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: {
    retry_after?: number;
    migrate_to_chat_id?: number;
  };
}

