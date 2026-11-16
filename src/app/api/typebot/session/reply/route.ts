import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit } from '@/lib/rate-limit';
import { loadSessionById } from '@/lib/typebot/session';
import { dispatchInboundToTypebot } from '@/lib/typebot/ingress';

const MAX_PAYLOAD_BYTES = 65536; // 64KB

/**
 * POST /api/typebot/session/reply
 *
 * Simulates or delivers an inbound reply to an active Typebot session.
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
    const tenantLimit = checkRateLimit(`tb:reply:${accountId}`, { limit: 120, windowMs: 60000 });
    if (!tenantLimit.success) {
      return NextResponse.json({ error: 'Rate limit exceeded for this account' }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));

    const { sessionId, text, replyId, replyTitle } = body;

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing required field: sessionId' }, { status: 400 });
    }

    const session = await loadSessionById(supabase, sessionId);
    if (!session || session.accountId !== accountId) {
      return NextResponse.json({ error: 'Session not found or access denied' }, { status: 404 });
    }

    if (session.status !== 'active' && session.status !== 'waiting_input') {
      return NextResponse.json(
        { error: `Session is not active (current status: ${session.status})` },
        { status: 400 },
      );
    }

    const metaMessageId = `api_sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const dispatchResult = await dispatchInboundToTypebot(
      {
        accountId,
        userId,
        contactId: session.contactId,
        conversationId: session.conversationId,
        channel: session.channel,
        message: replyId
          ? {
              kind: 'interactive_reply',
              reply_id: replyId,
              reply_title: replyTitle || text || '',
              meta_message_id: metaMessageId,
            }
          : {
              kind: 'text',
              text: text || '',
              meta_message_id: metaMessageId,
            },
      },
      supabase,
    );

    return NextResponse.json({
      success: true,
      result: dispatchResult,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
