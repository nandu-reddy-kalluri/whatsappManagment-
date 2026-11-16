import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';

/**
 * GET /api/baileys/health
 * Returns health metrics, connection status, and heartbeat telemetry for the account's Baileys sessions.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount();
    const db = supabaseAdmin();

    const { data: sessions, error } = await db
      .from('baileys_sessions')
      .select('id, session_name, status, phone_number, jid, last_connected_at, last_heartbeat_at, risk_acknowledged, error_message')
      .eq('account_id', accountId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const now = Date.now();
    const formatted = (sessions || []).map((sess) => {
      const lastHeartbeatMs = sess.last_heartbeat_at ? new Date(sess.last_heartbeat_at).getTime() : 0;
      const heartbeatAgeSec = Math.floor((now - lastHeartbeatMs) / 1000);
      const isAlive = heartbeatAgeSec < 90; // Heartbeat expected every 30s

      return {
        id: sess.id,
        sessionName: sess.session_name,
        status: sess.status,
        phoneNumber: sess.phone_number,
        jid: sess.jid,
        riskAcknowledged: sess.risk_acknowledged,
        lastConnectedAt: sess.last_connected_at,
        lastHeartbeatAt: sess.last_heartbeat_at,
        heartbeatAgeSec,
        isWorkerAlive: isAlive,
        errorMessage: sess.error_message,
      };
    });

    return NextResponse.json({
      ok: true,
      sessionsCount: formatted.length,
      sessions: formatted,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

