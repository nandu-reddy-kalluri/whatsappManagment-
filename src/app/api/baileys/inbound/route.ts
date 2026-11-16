import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { processBaileysInboundMessage } from '@/lib/baileys/adapter';
import type { BaileysIncomingMessagePayload } from '@/lib/baileys/types';
import { logger } from '@/lib/logger';

const WORKER_SECRET = process.env.INTERNAL_WORKER_SECRET || (process.env.NODE_ENV !== 'production' ? 'wacrm-baileys-worker-internal-key' : '');

function isAuthorizedWorker(authHeader: string | null): boolean {
  if (!WORKER_SECRET || !authHeader) return false;
  const suppliedBuf = Buffer.from(authHeader);
  const expectedBuf = Buffer.from(WORKER_SECRET);
  if (suppliedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(suppliedBuf, expectedBuf);
}

/**
 * POST /api/baileys/inbound
 * Ingress endpoint for background worker to route inbound messages into Central Agent Runtime.
 */
export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('x-baileys-worker-secret');
    if (!isAuthorizedWorker(authHeader)) {
      logger.warn('Unauthorized Baileys worker inbound dispatch attempt');
      return NextResponse.json({ error: 'Unauthorized worker dispatch' }, { status: 401 });
    }

    const body = (await request.json()) as {
      accountId?: string;
      payload?: BaileysIncomingMessagePayload;
    };

    if (!body.accountId || !body.payload?.messageId) {
      return NextResponse.json(
        { error: 'Missing accountId or payload.messageId' },
        { status: 400 }
      );
    }

    // Validate accountId format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(body.accountId) && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Invalid accountId format' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const result = await processBaileysInboundMessage({
      db,
      accountId: body.accountId,
      payload: body.payload,
    });

    return NextResponse.json({
      ok: true,
      processed: result.processed,
      duplicate: result.duplicate ?? false,
      replyText: result.replyText,
    });
  } catch (err) {
    logger.error('Error in Baileys inbound route handler', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal Server Error' },
      { status: 500 }
    );
  }
}

