/**
 * Baileys Inbound Message Adapter & Central Agent Runtime Bridge
 * Phase 8 — Baileys Experimental Integration (Plan 08-02, BAIL-03)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { claimBaileysInboundLease, completeBaileysInboundLease, failBaileysInboundLease } from './auth';
import type { BaileysIncomingMessagePayload } from './types';
import { executeCentralAgentRuntime } from '@/lib/ai/runtime/engine';
import type { RuntimeExecutionInput } from '@/lib/ai/runtime/types';
import { logger } from '@/lib/logger';

export interface ResolveBaileysContactAndConversationResult {
  contactId: string;
  conversationId: string;
}

/**
 * Resolves or creates a contact and conversation for an incoming Baileys message.
 */
export async function resolveBaileysContactAndConversation(
  db: SupabaseClient,
  accountId: string,
  payload: BaileysIncomingMessagePayload
): Promise<ResolveBaileysContactAndConversationResult> {
  const normalizedPhone = payload.senderPhone.replace(/\D/g, '');
  const jid = payload.senderJid;
  const timestampMs = payload.timestamp < 1e11 ? payload.timestamp * 1000 : payload.timestamp;
  const isoTimestamp = new Date(timestampMs).toISOString();

  // 1. Resolve contact by baileys_jid or phone
  let contactId: string | null = null;
  const { data: existingContact } = await db
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .or(`baileys_jid.eq.${jid},phone.eq.${normalizedPhone}`)
    .maybeSingle();

  if (existingContact) {
    contactId = existingContact.id;
    // Update contact JID if it was only matched by phone
    await db
      .from('contacts')
      .update({ baileys_jid: jid, updated_at: new Date().toISOString() })
      .eq('id', contactId);
  } else {
    const { data: newContact, error: insertError } = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        baileys_jid: jid,
        phone: normalizedPhone,
        name: payload.pushName || `+${normalizedPhone}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (insertError || !newContact) {
      throw new Error(`Failed to create Baileys contact: ${insertError?.message || 'unknown error'}`);
    }
    contactId = newContact.id;
  }

  // 2. Resolve or create conversation with channel = 'baileys'
  let conversationId: string | null = null;
  const { data: existingConv } = await db
    .from('conversations')
    .select('id, status')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('channel', 'baileys')
    .maybeSingle();

  if (existingConv) {
    conversationId = existingConv.id;
  } else {
    const { data: newConv, error: convError } = await db
      .from('conversations')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        channel: 'baileys',
        status: 'open',
        unread_count: 0,
        last_message_at: isoTimestamp,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (convError || !newConv) {
      throw new Error(`Failed to create Baileys conversation: ${convError?.message || 'unknown error'}`);
    }
    conversationId = newConv.id;
  }

  if (!contactId || !conversationId) {
    throw new Error('Failed to resolve valid contact or conversation ID for Baileys message');
  }

  return { contactId, conversationId };
}

/**
 * Builds Central Agent Runtime execution input for Baileys.
 */
export function buildBaileysRuntimeInput(
  payload: BaileysIncomingMessagePayload,
  accountId: string,
  conversationId: string,
  contactId: string
): RuntimeExecutionInput {
  return {
    accountId,
    conversationId,
    contactId,
    channel: 'baileys',
    incomingMessage: payload.text || `[${payload.messageType}]`,
    metadata: {
      messageId: payload.messageId,
      senderJid: payload.senderJid,
      senderPhone: payload.senderPhone,
      pushName: payload.pushName,
      timestamp: payload.timestamp,
    },
  };
}

export interface ProcessBaileysInboundParams {
  db: SupabaseClient;
  accountId: string;
  payload: BaileysIncomingMessagePayload;
  onSendReply?: (text: string) => Promise<void>;
}

/**
 * Full end-to-end inbound processing pipeline for Baileys messages.
 */
export async function processBaileysInboundMessage({
  db,
  accountId,
  payload,
  onSendReply,
}: ProcessBaileysInboundParams): Promise<{ processed: boolean; duplicate?: boolean; replyText?: string }> {
  if (payload.fromMe) {
    return { processed: false }; // Ignore self-sent messages
  }

  // 1. Claim idempotency lease
  const leaseClaim = await claimBaileysInboundLease(db, accountId, payload.messageId, 'baileys_adapter');
  if (!leaseClaim.claimed) {
    logger.info('Duplicate or in-flight Baileys message ignored', {
      messageId: payload.messageId,
      status: leaseClaim.status,
    });
    return { processed: false, duplicate: true };
  }

  try {
    // 2. Resolve Contact and Conversation
    const { contactId, conversationId } = await resolveBaileysContactAndConversation(
      db,
      accountId,
      payload
    );

    const messageTimestampMs = payload.timestamp < 1e11 ? payload.timestamp * 1000 : payload.timestamp;

    // 3. Record customer inbound message
    await db.from('messages').insert({
      conversation_id: conversationId,
      sender_type: 'customer',
      content_type: payload.messageType === 'audio' ? 'audio' : 'text',
      content_text: payload.text || `[${payload.messageType}]`,
      message_id: payload.messageId,
      status: 'delivered',
      created_at: new Date(messageTimestampMs).toISOString(),
    });

    // 4. Check human operator handoff locks
    const { data: conv } = await db
      .from('conversations')
      .select('status, ai_autoreply_disabled, assigned_agent_id')
      .eq('id', conversationId)
      .maybeSingle();

    const isHandedOff = Boolean(conv?.ai_autoreply_disabled || conv?.assigned_agent_id);
    if (isHandedOff) {
      logger.info('Baileys conversation is assigned to human or AI disabled, skipping runtime', {
        conversationId,
      });
      await completeBaileysInboundLease(db, accountId, payload.messageId, leaseClaim.fencingToken);
      return { processed: true };
    }

    // 5. Central Agent Runtime execution
    const runtimeInput = buildBaileysRuntimeInput(payload, accountId, conversationId, contactId);
    const executionResult = await executeCentralAgentRuntime(runtimeInput);

    // 6. Deliver reply through Baileys socket if generated
    if (executionResult.replyText && executionResult.replyText.trim()) {
      if (onSendReply) {
        await onSendReply(executionResult.replyText);
      }

      await db.from('messages').insert({
        conversation_id: conversationId,
        sender_type: 'bot',
        content_type: 'text',
        content_text: executionResult.replyText,
        status: 'sent',
        created_at: new Date().toISOString(),
      });
    }

    // 7. Complete lease
    await completeBaileysInboundLease(db, accountId, payload.messageId, leaseClaim.fencingToken);
    return { processed: true, replyText: executionResult.replyText };
  } catch (err) {
    logger.error('Error processing Baileys inbound message', {
      messageId: payload.messageId,
      error: err instanceof Error ? err.message : String(err),
    });
    await failBaileysInboundLease(
      db,
      accountId,
      payload.messageId,
      leaseClaim.fencingToken,
      true,
      err instanceof Error ? err.message : String(err)
    );
    throw err;
  }
}
