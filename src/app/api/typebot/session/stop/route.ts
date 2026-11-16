import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit } from '@/lib/rate-limit';
import { loadSessionById, closeSession } from '@/lib/typebot/session';

const MAX_PAYLOAD_BYTES = 65536; // 64KB

/**
 * POST /api/typebot/session/stop
 *
 * Terminates or cancels an active Typebot session.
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

    const { supabase, accountId } = await requireRole('agent');

    // 2. Tenant rate limit
    const tenantLimit = checkRateLimit(`tb:stop:${accountId}`, { limit: 60, windowMs: 60000 });
    if (!tenantLimit.success) {
      return NextResponse.json({ error: 'Rate limit exceeded for this account' }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));

    const { sessionId, reason = 'cancelled' } = body;

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing required field: sessionId' }, { status: 400 });
    }

    const session = await loadSessionById(supabase, sessionId);
    if (!session || session.accountId !== accountId) {
      return NextResponse.json({ error: 'Session not found or access denied' }, { status: 404 });
    }

    await closeSession(supabase, sessionId, reason === 'completed' ? 'completed' : 'cancelled');

    return NextResponse.json({
      success: true,
      sessionId,
      status: reason === 'completed' ? 'completed' : 'cancelled',
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
