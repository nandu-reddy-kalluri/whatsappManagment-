/**
 * Telegram Inbound Normalizer & Contact/Conversation Mapper
 * Phase 7 — Telegram Bot Integration (TG-02)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { TelegramUpdate, TelegramInboundPayload } from './types';
import type { RuntimeExecutionInput } from '@/lib/ai/runtime/types';

/**
 * Normalizes a raw Telegram Update into a structured TelegramInboundPayload.
 */
export function normalizeTelegramUpdate(update: TelegramUpdate): TelegramInboundPayload | null {
  if (!update || typeof update.update_id !== 'number') {
    return null;
  }

  // 1. Interactive callback query (button tap)
  if (update.callback_query) {
    const cb = update.callback_query;
    return {
      updateId: update.update_id,
      messageId: cb.message?.message_id || update.update_id,
      chatId: cb.message?.chat.id || cb.from.id,
      sender: cb.from,
      messageType: 'callback',
      callbackData: cb.data,
      callbackQueryId: cb.id,
      text: cb.data,
      timestamp: cb.message?.date ? cb.message.date * 1000 : Date.now(),
    };
  }

  // 2. Regular message update
  const msg = update.message;
  if (!msg || !msg.from) {
    return null;
  }

  const base: TelegramInboundPayload = {
    updateId: update.update_id,
    messageId: msg.message_id,
    chatId: msg.chat.id,
    sender: msg.from,
    messageType: 'text',
    timestamp: msg.date * 1000,
  };

  if (msg.text) {
    return {
      ...base,
      messageType: 'text',
      text: msg.text,
    };
  }

  if (msg.photo && msg.photo.length > 0) {
    // Highest resolution is last in the array
    const largest = msg.photo[msg.photo.length - 1];
    return {
      ...base,
      messageType: 'photo',
      fileId: largest.file_id,
      fileSize: largest.file_size,
      caption: msg.caption,
      text: msg.caption,
    };
  }

  if (msg.voice) {
    return {
      ...base,
      messageType: 'voice',
      fileId: msg.voice.file_id,
      fileSize: msg.voice.file_size,
      mimeType: msg.voice.mime_type || 'audio/ogg',
      caption: msg.caption,
      text: msg.caption,
    };
  }

  if (msg.audio) {
    return {
      ...base,
      messageType: 'audio',
      fileId: msg.audio.file_id,
      fileSize: msg.audio.file_size,
      fileName: msg.audio.title || 'audio.mp3',
      mimeType: msg.audio.mime_type || 'audio/mpeg',
      caption: msg.caption,
      text: msg.caption,
    };
  }

  if (msg.document) {
    return {
      ...base,
      messageType: 'document',
      fileId: msg.document.file_id,
      fileSize: msg.document.file_size,
      fileName: msg.document.file_name,
      mimeType: msg.document.mime_type,
      caption: msg.caption,
      text: msg.caption,
    };
  }

  if (msg.location) {
    return {
      ...base,
      messageType: 'location',
      location: msg.location,
      text: `Location: ${msg.location.latitude}, ${msg.location.longitude}`,
    };
  }

  return base;
}

/**
 * Maps a Telegram user and chat into tenant-scoped contact and conversation rows.
 */
export async function resolveTelegramContactAndConversation(
  supabase: SupabaseClient,
  accountId: string,
  payload: TelegramInboundPayload
): Promise<{ contactId: string; conversationId: string; created: boolean }> {
  const telegramUserId = payload.sender.id;
  const fullName = [payload.sender.first_name, payload.sender.last_name].filter(Boolean).join(' ') || 'Telegram User';
  const username = payload.sender.username;

  // Resolve account owner user_id to satisfy NOT NULL FK constraints on contacts/conversations
  let ownerUserId: string | undefined;
  try {
    const accQuery = supabase.from('accounts');
    if (typeof accQuery?.select === 'function') {
      const { data: account } = await accQuery
        .select('owner_user_id')
        .eq('id', accountId)
        .maybeSingle();
      ownerUserId = account?.owner_user_id;
    }

    if (!ownerUserId) {
      const profQuery = supabase.from('profiles');
      if (typeof profQuery?.select === 'function') {
        const { data: profile } = await profQuery
          .select('user_id')
          .eq('account_id', accountId)
          .maybeSingle();
        ownerUserId = profile?.user_id;
      }
    }
  } catch {
    // Non-blocking in mock environments
  }

  // 1. Find or create contact
  let contactId: string;
  const { data: existingContact } = await supabase
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('telegram_user_id', telegramUserId)
    .maybeSingle();

  if (existingContact) {
    contactId = existingContact.id;
  } else {
    // Generate virtual phone for contact schema constraint (phone is NOT NULL in initial schema)
    const virtualPhone = `tg_${telegramUserId}`;
    const { data: newContact, error: contactErr } = await supabase
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone: virtualPhone,
        name: fullName,
        telegram_user_id: telegramUserId,
        telegram_username: username,
      })
      .select('id')
      .single();

    if (contactErr || !newContact) {
      throw new Error(`Failed to create Telegram contact: ${contactErr?.message}`);
    }
    contactId = newContact.id;
  }

  // 2. Find or create conversation thread
  let conversationId: string;
  let created = false;

  const { data: existingConv } = await supabase
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('channel', 'telegram')
    .maybeSingle();

  if (existingConv) {
    conversationId = existingConv.id;
  } else {
    const { data: newConv, error: convErr } = await supabase
      .from('conversations')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        contact_id: contactId,
        channel: 'telegram',
        status: 'open',
        ai_autoreply_disabled: false,
        unread_count: 1,
        last_message_text: payload.text || payload.caption || `[${payload.messageType}]`,
        last_message_at: new Date(payload.timestamp).toISOString(),
      })
      .select('id')
      .single();

    if (convErr || !newConv) {
      throw new Error(`Failed to create Telegram conversation: ${convErr?.message}`);
    }
    conversationId = newConv.id;
    created = true;
  }

  return { contactId, conversationId, created };
}

/**
 * Transforms a Telegram inbound payload into RuntimeExecutionInput for the Central Agent Runtime.
 */
export function buildTelegramRuntimeInput(
  payload: TelegramInboundPayload,
  accountId: string,
  conversationId: string,
  contactId: string
): RuntimeExecutionInput {
  return {
    accountId,
    conversationId,
    contactId,
    incomingMessage: payload.text || payload.caption || '',
    channel: 'telegram',
  };
}
