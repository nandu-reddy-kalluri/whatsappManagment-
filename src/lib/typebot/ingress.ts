import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { loadActiveSessionForContact, createSession, updateSession, closeSession } from './session';
import { defaultViewerClient } from './viewer-client';
import { executeTypebotTurn } from './runtime-engine';
import { sendTypebotTurnOutput } from './outbound';
import { convertWacrmFlowToTypebot } from './converter';
import type { TypebotV6 } from './types';
import type {
  DispatchTypebotResult,
  NormalizedTypebotInbound,
  TypebotSessionState,
  TypebotStepResult,
} from './runtime-types';
import type { FlowNodeRow, FlowRow } from '@/lib/flows/types';

export interface DispatchTypebotInput {
  accountId: string;
  userId: string;
  contactId: string;
  conversationId: string;
  channel?: 'whatsapp' | 'telegram' | 'baileys';
  message: {
    kind: 'text' | 'interactive_reply' | 'media';
    text?: string;
    reply_id?: string;
    reply_title?: string;
    media_url?: string;
    media_type?: 'image' | 'video' | 'audio' | 'document';
    meta_message_id: string;
  };
  contactPhone?: string;
  contactName?: string;
}

export async function dispatchInboundToTypebot(
  input: DispatchTypebotInput,
  dbClient?: SupabaseClient,
): Promise<DispatchTypebotResult> {
  const db = dbClient || supabaseAdmin();
  const { accountId, userId, contactId, conversationId, channel = 'whatsapp', message } = input;

  // 1. Normalize the inbound message into Typebot format
  const normalizedInbound: NormalizedTypebotInbound = {
    type: message.kind === 'interactive_reply' ? 'button_reply' : message.kind === 'media' ? 'media' : 'text',
    text: message.text || message.reply_title || '',
    replyId: message.reply_id,
    mediaUrl: message.media_url,
    mediaType: message.media_type,
    rawMessageId: message.meta_message_id,
    contactPhone: input.contactPhone,
    contactName: input.contactName,
  };

  try {
    // 2. Check for an active Typebot session for this contact
    const activeSession = await loadActiveSessionForContact(db, accountId, contactId);

    if (activeSession) {
      // Idempotency check: if this Meta message ID was already processed, ignore
      if (activeSession.lastInboundMessageId === message.meta_message_id) {
        return {
          consumed: true,
          sessionId: activeSession.id,
          outcome: 'duplicate_ignored',
        };
      }

      // Execute subsequent turn for active session
      const turnResult = await executeTurnForSession(db, activeSession, normalizedInbound);

      if (turnResult) {
        // Send generated Typebot messages and interactive prompts to customer
        const sendRes = await sendTypebotTurnOutput({
          accountId,
          userId,
          conversationId,
          contactId,
          messages: turnResult.messages,
          input: turnResult.input,
          variables: turnResult.newSessionState.variables,
        });

        // Persist updated session state
        await updateSession(db, activeSession.id, {
          ...turnResult.newSessionState,
          lastInboundMessageId: message.meta_message_id,
          lastPromptMessageId: sendRes.lastPromptMessageId,
        });

        if (turnResult.isCompleted) {
          await closeSession(db, activeSession.id, 'completed');
        }

        return {
          consumed: true,
          sessionId: activeSession.id,
          outcome: 'continued',
        };
      }
    }

    // 3. No active session -> check if inbound message matches a Typebot entry trigger
    const entryTypebot = await findEntryTypebot(db, accountId, normalizedInbound);
    if (!entryTypebot) {
      return { consumed: false, outcome: 'no_match' };
    }

    // Create a new session
    const newSession = await createSession(db, {
      accountId,
      typebotId: entryTypebot.typebot.id,
      publicId: entryTypebot.typebot.publicId || undefined,
      contactId,
      conversationId,
      channel,
      variables: {
        contact_name: input.contactName || '',
        contact_phone: input.contactPhone || '',
      },
    });

    // Execute first turn
    const initialTurn = await executeTurnForSession(db, newSession, normalizedInbound, entryTypebot.typebot);

    if (initialTurn) {
      const sendRes = await sendTypebotTurnOutput({
        accountId,
        userId,
        conversationId,
        contactId,
        messages: initialTurn.messages,
        input: initialTurn.input,
        variables: initialTurn.newSessionState.variables,
      });

      await updateSession(db, newSession.id, {
        ...initialTurn.newSessionState,
        lastInboundMessageId: message.meta_message_id,
        lastPromptMessageId: sendRes.lastPromptMessageId,
      });

      if (initialTurn.isCompleted) {
        await closeSession(db, newSession.id, 'completed');
      }

      return {
        consumed: true,
        sessionId: newSession.id,
        outcome: 'started',
      };
    }

    return { consumed: false, outcome: 'no_match' };
  } catch (err) {
    console.error('[typebot-ingress] dispatchInboundToTypebot exception:', err);
    return {
      consumed: false,
      outcome: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function executeTurnForSession(
  db: SupabaseClient,
  session: TypebotSessionState,
  inbound: NormalizedTypebotInbound,
  fallbackTypebot?: TypebotV6,
): Promise<TypebotStepResult | null> {
  // Try Mode A: Remote Typebot Viewer Client if session is in viewer mode
  if (session.runtimeMode === 'viewer' && session.viewerSessionId) {
    const remoteRes = await defaultViewerClient.continueChat({
      viewerSessionId: session.viewerSessionId,
      message: inbound,
      sessionState: session,
    });
    if (remoteRes) {
      return remoteRes;
    }
  }

  // Fallback to Mode B: In-Process Engine
  const typebot = fallbackTypebot || (await loadTypebotById(db, session.typebotId, session.accountId));
  if (!typebot) return null;

  return executeTypebotTurn({
    typebot,
    sessionState: session,
    inputMessage: inbound,
    db,
  });
}

async function findEntryTypebot(
  db: SupabaseClient,
  accountId: string,
  inbound: NormalizedTypebotInbound,
): Promise<{ flow: FlowRow; typebot: TypebotV6 } | null> {
  try {
    const { data: flows, error } = await db
      .from('flows')
      .select('*')
      .eq('account_id', accountId)
      .eq('status', 'active');

    if (error || !flows || flows.length === 0) return null;

    const lowerText = inbound.text.trim().toLowerCase();

    for (const flow of flows) {
      const cfg = (flow.trigger_config || {}) as Record<string, unknown>;
      const meta = (('metadata' in flow && typeof flow.metadata === 'object' && flow.metadata !== null)
        ? flow.metadata
        : {}) as Record<string, unknown>;
      const isTypebot = Boolean(cfg.is_typebot || cfg.typebot || meta.is_typebot || meta.typebot);

      if (!isTypebot) continue;

      // Keyword match
      if (flow.trigger_type === 'keyword' && Array.isArray(cfg.keywords)) {
        const matches = (cfg.keywords as string[]).some((kw) => {
          const k = String(kw || '').trim().toLowerCase();
          return k.length > 0 && (lowerText === k || lowerText.includes(k));
        });

        if (matches) {
          const typebot = await loadTypebotById(db, flow.id, accountId);
          if (typebot) {
            return { flow, typebot };
          }
        }
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[typebot-ingress] findEntryTypebot notice:', err);
    }
  }

  return null;
}

export async function loadTypebotById(
  db: SupabaseClient,
  flowOrTypebotId: string,
  accountId: string,
): Promise<TypebotV6 | null> {
  try {
    const { data: flow } = await db
      .from('flows')
      .select('*')
      .eq('id', flowOrTypebotId)
      .eq('account_id', accountId)
      .maybeSingle();

    if (!flow) return null;

    // Check if raw Typebot JSON is stored in trigger_config.typebot
    const cfg = (flow.trigger_config || {}) as Record<string, unknown>;
    if (cfg.typebot && typeof cfg.typebot === 'object') {
      return cfg.typebot as TypebotV6;
    }

    // Load nodes and convert using the Wave 3 converter
    const { data: nodes } = await db
      .from('flow_nodes')
      .select('*')
      .eq('flow_id', flow.id);

    return convertWacrmFlowToTypebot(flow as FlowRow, (nodes || []) as FlowNodeRow[]);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[typebot-ingress] loadTypebotById notice:', err);
    }
    return null;
  }
}
