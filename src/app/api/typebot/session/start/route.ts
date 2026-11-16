import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit } from '@/lib/rate-limit';
import { loadActiveSessionForContact, createSession, updateSession, closeSession } from '@/lib/typebot/session';
import { loadTypebotById } from '@/lib/typebot/ingress';
import { executeTypebotTurn } from '@/lib/typebot/runtime-engine';
import { sendTypebotTurnOutput } from '@/lib/typebot/outbound';
import { defaultViewerClient } from '@/lib/typebot/viewer-client';
import type { NormalizedTypebotInbound } from '@/lib/typebot/runtime-types';

const MAX_PAYLOAD_BYTES = 65536; // 64KB

/**
 * POST /api/typebot/session/start
 *
 * Programmatically starts a Typebot session for a contact on WhatsApp, Telegram, or Baileys.
 */
export async function POST(request: Request) {
  try {
    // 1. IP rate limit & payload size guard
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > MAX_PAYLOAD_BYTES) {
      return NextResponse.json({ error: 'Payload too large (max 64KB)' }, { status: 413 });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
    const ipLimit = checkRateLimit(`ip:${ip}:typebot`, { limit: 100, windowMs: 60000 });
    if (!ipLimit.success) {
      return NextResponse.json({ error: 'Too many requests from this IP address' }, { status: 429 });
    }

    const { supabase, accountId, userId } = await requireRole('agent');

    // 2. Tenant rate limit
    const tenantLimit = checkRateLimit(`tb:start:${accountId}`, { limit: 60, windowMs: 60000 });
    if (!tenantLimit.success) {
      return NextResponse.json({ error: 'Rate limit exceeded for this account' }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));

    const { flowId, contactId, conversationId, channel = 'whatsapp', variables = {}, forceRestart = false } = body;

    if (!flowId || !contactId) {
      return NextResponse.json(
        { error: 'Missing required fields: flowId and contactId are required' },
        { status: 400 },
      );
    }

    // Verify contact belongs to account
    const { data: contact, error: contactErr } = await supabase
      .from('contacts')
      .select('id, name, phone')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle();

    if (contactErr || !contact) {
      return NextResponse.json({ error: 'Contact not found or access denied' }, { status: 404 });
    }

    // Resolve or verify conversation
    let resolvedConversationId = conversationId;
    if (resolvedConversationId) {
      const { data: conv } = await supabase
        .from('conversations')
        .select('id')
        .eq('id', resolvedConversationId)
        .eq('contact_id', contactId)
        .eq('account_id', accountId)
        .maybeSingle();

      if (!conv) {
        return NextResponse.json(
          { error: 'Conversation not found or does not belong to specified contact/account' },
          { status: 404 },
        );
      }
    } else {
      const { data: conv } = await supabase
        .from('conversations')
        .select('id')
        .eq('contact_id', contactId)
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      resolvedConversationId = conv?.id;
    }

    if (!resolvedConversationId) {
      return NextResponse.json(
        { error: 'No active conversation found for contact; please provide conversationId' },
        { status: 400 },
      );
    }

    // Check for existing active session
    const existingSession = await loadActiveSessionForContact(supabase, accountId, contactId);
    if (existingSession) {
      if (forceRestart) {
        await closeSession(supabase, existingSession.id, 'cancelled');
      } else {
        return NextResponse.json(
          {
            error: 'An active session already exists for this contact',
            sessionId: existingSession.id,
            status: existingSession.status,
          },
          { status: 409 },
        );
      }
    }

    // Load Typebot definition
    const typebot = await loadTypebotById(supabase, flowId, accountId);
    if (!typebot) {
      return NextResponse.json({ error: 'Typebot or flow definition not found' }, { status: 404 });
    }

    // Create session
    const newSession = await createSession(supabase, {
      accountId,
      typebotId: typebot.id || flowId,
      publicId: typebot.publicId || undefined,
      contactId,
      conversationId: resolvedConversationId,
      channel,
      variables: {
        contact_name: contact.name || '',
        contact_phone: contact.phone || '',
        ...variables,
      },
    });

    const normalizedInbound: NormalizedTypebotInbound = {
      type: 'text',
      text: '/start',
      contactPhone: contact.phone,
      contactName: contact.name,
    };

    // Execute initial turn
    let turnResult = null;
    if (newSession.runtimeMode === 'viewer' && defaultViewerClient.isHealthy()) {
      turnResult = await defaultViewerClient.startChat({
        publicId: typebot.publicId || typebot.id,
        sessionState: newSession,
      });
    }

    if (!turnResult) {
      turnResult = await executeTypebotTurn({
        typebot,
        sessionState: newSession,
        inputMessage: normalizedInbound,
        db: supabase,
      });
    }

    let lastPromptMessageId: string | null = null;
    if (turnResult) {
      const sendRes = await sendTypebotTurnOutput({
        accountId,
        userId,
        conversationId: resolvedConversationId,
        contactId,
        messages: turnResult.messages,
        input: turnResult.input,
        variables: turnResult.newSessionState.variables,
      });
      lastPromptMessageId = sendRes.lastPromptMessageId || null;

      await updateSession(supabase, newSession.id, {
        ...turnResult.newSessionState,
        lastPromptMessageId,
      });

      if (turnResult.isCompleted) {
        await closeSession(supabase, newSession.id, 'completed');
      }
    }

    return NextResponse.json({
      success: true,
      sessionId: newSession.id,
      status: turnResult?.isCompleted ? 'completed' : 'active',
      messagesCount: turnResult?.messages.length ?? 0,
      waitingInput: turnResult?.input ? turnResult.input.type : null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
