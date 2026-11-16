import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { logger } from '@/lib/logger';

/**
 * POST /api/baileys/session/ack-risk
 * Records explicit risk acknowledgment from an account administrator (BAIL-04).
 */
export async function POST() {
  try {
    await requireRole('admin');
    const { accountId, userId } = await getCurrentAccount();
    const db = supabaseAdmin();

    const now = new Date().toISOString();

    const { error } = await db.from('baileys_sessions').upsert(
      {
        account_id: accountId,
        session_name: 'default',
        risk_acknowledged: true,
        risk_acknowledged_at: now,
        risk_acknowledged_by: userId,
        status: 'disconnected',
        updated_at: now,
      },
      { onConflict: 'account_id,session_name' }
    );

    if (error) {
      logger.error('Failed to acknowledge Baileys risk disclosure', {
        accountId,
        userId,
        error: error.message,
      });
      return NextResponse.json(
        { error: `Database error: ${error.message}` },
        { status: 500 }
      );
    }

    logger.info('Baileys risk disclosure acknowledged by administrator', {
      accountId,
      userId,
      timestamp: now,
    });

    return NextResponse.json({
      acknowledged: true,
      acknowledgedAt: now,
      acknowledgedBy: userId,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

