import { NextResponse, after } from 'next/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import {
  claimTelegramInboundLease,
  completeTelegramInboundLease,
  failTelegramInboundLease,
} from '@/lib/telegram/config';
import {
  normalizeTelegramUpdate,
  resolveTelegramContactAndConversation,
  buildTelegramRuntimeInput,
} from '@/lib/telegram/adapter';
import { sendMessage, sendChatAction, answerCallbackQuery } from '@/lib/telegram/api';
import { executeCentralAgentRuntime } from '@/lib/ai/runtime/engine';
import { decrypt } from '@/lib/whatsapp/encryption';
import type { TelegramUpdate } from '@/lib/telegram/types';
import type { ParsedInbound } from '@/lib/flows/types';
import { logger } from '@/lib/logger';

export const maxDuration = 60;

/**
 * POST /api/telegram/webhook
 * Receives, authenticates, deduplicates, and processes inbound Telegram updates.
 */
export async function POST(request: Request) {
  const secretHeader = request.headers.get('x-telegram-bot-api-secret-token');

  if (!secretHeader) {
    return NextResponse.json({ error: 'Missing secret token header' }, { status: 401 });
  }

  const db = supabaseAdmin();

  // 1. Locate matching tenant config by secret token
  const { data: config, error: configErr } = await db
    .from('telegram_config')
    .select('*')
    .eq('secret_token', secretHeader)
    .eq('status', 'connected')
    .maybeSingle();

  if (configErr || !config) {
    logger.warn('Telegram webhook received with invalid or unregistered secret token');
    return NextResponse.json({ error: 'Unauthorized secret token' }, { status: 401 });
  }

  const accountId = config.account_id;

  // 2. Parse Telegram Update
  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const normalized = normalizeTelegramUpdate(update);
  if (!normalized) {
    // Acknowledge non-actionable update (e.g. status changes) with 200 OK
    return NextResponse.json({ ok: true, ignored: true });
  }

  // 3. Persistent Inbound Idempotency & Concurrency Claim
  const leaseClaim = await claimTelegramInboundLease(db, accountId, normalized.updateId);
  if (!leaseClaim.claimed) {
    logger.info('Duplicate or in-flight Telegram update ignored', {
      updateId: normalized.updateId,
      status: leaseClaim.status,
    });
    return NextResponse.json({ ok: true, duplicate: true });
  }

  // 4. Execute turn processing inside serverless after() lifecycle
  after(async () => {
    try {
      // Resolve or create contact and conversation
      const { contactId, conversationId } = await resolveTelegramContactAndConversation(
        db,
        accountId,
        normalized
      );

      // Decrypt bot token
      let botToken = '';
      try {
        botToken = decrypt(config.bot_token);
      } catch {
        logger.error('Failed to decrypt bot token in Telegram webhook handler', { accountId });
        await failTelegramInboundLease(db, accountId, normalized.updateId, leaseClaim.fencingToken, false, 'Decryption failure');
        return;
      }

      // Record incoming message in messages table
      await db.from('messages').insert({
        conversation_id: conversationId,
        sender_type: 'customer',
        content_type: normalized.messageType === 'voice' ? 'audio' : normalized.messageType === 'photo' ? 'image' : 'text',
        content_text: normalized.text || normalized.caption || `[${normalized.messageType}]`,
        message_id: `tg_${normalized.messageId}`,
        status: 'delivered',
        created_at: new Date(normalized.timestamp).toISOString(),
      });

      // Acknowledge Telegram callback query if this was an interactive button click
      if (normalized.messageType === 'callback' && normalized.callbackQueryId) {
        try {
          await answerCallbackQuery(botToken, normalized.callbackQueryId);
        } catch (cbErr) {
          logger.warn('Failed to answer Telegram callback query (non-blocking)', { error: String(cbErr) });
        }
      }

      // Check special bot commands
      const commandText = normalized.text?.trim().toLowerCase();
      if (commandText === '/human' || commandText === '/operator') {
        await db
          .from('conversations')
          .update({
            ai_autoreply_disabled: true,
            status: 'pending',
            updated_at: new Date().toISOString(),
          })
          .eq('id', conversationId);

        await sendMessage(botToken, {
          chatId: normalized.chatId,
          text: '👤 A human team member has been notified and will take over this conversation shortly.\n\nSend /ai or /reset at any time to return to the AI assistant.',
        });
        await completeTelegramInboundLease(db, accountId, normalized.updateId, leaseClaim.fencingToken);
        return;
      }

      if (
        commandText === '/reset' ||
        commandText === '/ai' ||
        commandText === '/bot' ||
        commandText === '/start' ||
        commandText === '/resume'
      ) {
        await db
          .from('flow_runs')
          .update({
            status: 'cancelled',
            end_reason: 'user_reset',
            ended_at: new Date().toISOString(),
          })
          .eq('account_id', accountId)
          .eq('contact_id', contactId)
          .eq('status', 'active');

        await db
          .from('conversations')
          .update({
            ai_autoreply_disabled: false,
            assigned_agent_id: null,
            status: 'open',
            updated_at: new Date().toISOString(),
          })
          .eq('id', conversationId);

        await sendMessage(botToken, {
          chatId: normalized.chatId,
          text: '🤖 AI Assistant is now active! How can I help you today?',
        });
        await completeTelegramInboundLease(db, accountId, normalized.updateId, leaseClaim.fencingToken);
        return;
      }

      // Check human operator handoff lock
      const { data: conv } = await db
        .from('conversations')
        .select('status, ai_autoreply_disabled, assigned_agent_id')
        .eq('id', conversationId)
        .maybeSingle();

      const isHandedOff = Boolean(conv?.ai_autoreply_disabled || conv?.assigned_agent_id);

      if (isHandedOff) {
        logger.info('Telegram conversation is handed off or assigned to human, bot automation suppressed', { conversationId });
        await completeTelegramInboundLease(db, accountId, normalized.updateId, leaseClaim.fencingToken);
        return;
      }

      // Determine if this is the contact's first inbound message
      const { count: inboundCount } = await db
        .from('messages')
        .select('*', { count: 'exact', head: true })
        .eq('conversation_id', conversationId)
        .eq('sender_type', 'customer');
      const isFirstInboundMessage = (inboundCount ?? 0) <= 1;

      // 1. Check Visual Workflows (Flows Engine)
      const isInteractive = normalized.messageType === 'callback' && Boolean(normalized.callbackData);
      const parsedMessage: ParsedInbound = isInteractive
        ? {
            kind: 'interactive_reply',
            reply_id: normalized.callbackData!,
            reply_title: normalized.text || normalized.callbackData!,
            meta_message_id: `tg_cb_${normalized.messageId}`,
          }
        : {
            kind: 'text',
            text: normalized.text ?? '',
            meta_message_id: `tg_${normalized.messageId}`,
          };

      const { dispatchInboundToFlows } = await import('@/lib/flows/engine');
      const flowResult = await dispatchInboundToFlows({
        accountId,
        userId: accountId,
        contactId,
        conversationId,
        message: parsedMessage,
        isFirstInboundMessage,
      });

      if (flowResult.consumed) {
        logger.info('Telegram update consumed by Visual Flow', {
          updateId: normalized.updateId,
          flowRunId: flowResult.flow_run_id,
          outcome: flowResult.outcome,
        });
        await completeTelegramInboundLease(db, accountId, normalized.updateId, leaseClaim.fencingToken);
        return;
      }

      // 2. Trigger Event-Based Automations
      const { runAutomationsForTrigger } = await import('@/lib/automations/engine');
      const automationTriggers: Array<
        'new_message_received' | 'keyword_match' | 'first_inbound_message' | 'interactive_reply'
      > = ['new_message_received', 'keyword_match'];

      if (isFirstInboundMessage) {
        automationTriggers.push('first_inbound_message');
      }
      if (isInteractive) {
        automationTriggers.push('interactive_reply');
      }

      for (const trig of automationTriggers) {
        await runAutomationsForTrigger({
          accountId,
          triggerType: trig,
          contactId,
          context: {
            conversation_id: conversationId,
            message_text: normalized.text || normalized.caption || '',
            interactive_reply_id: normalized.callbackData,
          },
        }).catch((err) => {
          logger.warn('Automation dispatch error on Telegram inbound (non-blocking)', { error: String(err) });
        });
      }

      // 3. Fallback to Central AI Agent Runtime
      try {
        await sendChatAction(botToken, normalized.chatId, 'typing');
      } catch (typingErr) {
        logger.warn('Failed to send Telegram typing action (non-blocking)', { error: String(typingErr) });
      }

      const runtimeInput = buildTelegramRuntimeInput(normalized, accountId, conversationId, contactId);
      const executionResult = await executeCentralAgentRuntime(runtimeInput);

      if (executionResult.replyText && executionResult.replyText.trim()) {
        await sendMessage(botToken, {
          chatId: normalized.chatId,
          text: executionResult.replyText,
          replyToMessageId: normalized.messageId,
        });

        await db.from('messages').insert({
          conversation_id: conversationId,
          sender_type: 'bot',
          content_type: 'text',
          content_text: executionResult.replyText,
          status: 'sent',
          created_at: new Date().toISOString(),
        });
      }

      await completeTelegramInboundLease(db, accountId, normalized.updateId, leaseClaim.fencingToken);
    } catch (err) {
      logger.error('Error processing Telegram inbound update', {
        updateId: normalized.updateId,
        error: err instanceof Error ? err.message : String(err),
      });
      await failTelegramInboundLease(
        db,
        accountId,
        normalized.updateId,
        leaseClaim.fencingToken,
        true,
        err instanceof Error ? err.message : String(err)
      );
    }
  });

  return NextResponse.json({ ok: true });
}
