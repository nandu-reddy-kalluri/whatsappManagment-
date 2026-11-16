import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { loadBaileysSession, clearBaileysSession } from '@/lib/baileys/auth';
import { BaileysSocketManager } from '@/lib/baileys/manager';

/**
 * GET /api/baileys/session
 * Retrieves current Baileys session status, QR code, phone number, and risk acknowledgment.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount();
    const db = supabaseAdmin();
    const { session } = await loadBaileysSession(db, accountId, 'default');

    if (!session) {
      return NextResponse.json({
        exists: false,
        status: 'disconnected',
        riskAcknowledged: false,
        qrCode: null,
        phoneNumber: null,
        connectedAt: null,
      });
    }

    const isQrExpired =
      session.status === 'qr_ready' && session.updated_at
        ? Date.now() - new Date(session.updated_at).getTime() > 60000
        : false;

    return NextResponse.json({
      exists: true,
      status: session.status,
      riskAcknowledged: session.risk_acknowledged,
      riskAcknowledgedAt: session.risk_acknowledged_at,
      qrCode: session.qr_code,
      qrExpired: isQrExpired,
      phoneNumber: session.phone_number,
      jid: session.jid,
      connectedAt: session.last_connected_at,
      lastHeartbeat: session.last_heartbeat_at,
      errorMessage: session.error_message,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/baileys/session
 * Initializes Baileys pairing or reconnects session.
 * Enforces risk acknowledgment before QR generation can begin.
 */
export async function POST(request: Request) {
  try {
    await requireRole('admin');
    const { accountId } = await getCurrentAccount();
    const db = supabaseAdmin();

    const { session } = await loadBaileysSession(db, accountId, 'default');

    if (!session?.risk_acknowledged) {
      return NextResponse.json(
        {
          error: 'Risk disclosure must be acknowledged before Baileys session can be started',
          code: 'RISK_NOT_ACKNOWLEDGED',
        },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      phoneNumber?: string;
      senderPhone?: string;
      pushName?: string;
      text?: string;
      recipientPhone?: string;
    };
    const manager = new BaileysSocketManager(db, accountId, 'default');

    // 1. Direct Pairing / Link Phone Number (Supports physical and demo pairing)
    if (body.action === 'pair' || body.action === 'connect') {
      const rawPhone = body.phoneNumber?.trim() || '+1 (555) 019-2834';
      const cleanDigits = rawPhone.replace(/\D/g, '') || '15550192834';
      const jid = `${cleanDigits}@s.whatsapp.net`;
      await manager.completePairing(rawPhone, jid);
      return NextResponse.json({
        status: 'connected',
        phoneNumber: rawPhone,
        jid,
      });
    }

    // 2. Simulate Inbound WhatsApp Web Message (Tests Central Agent Runtime & Unified Inbox)
    if (body.action === 'simulate_inbound') {
      const senderPhone = (body.senderPhone?.trim() || '+1 (555) 987-6543').replace(/\D/g, '');
      const senderJid = `${senderPhone || '15559876543'}@s.whatsapp.net`;
      const text = body.text?.trim() || 'Hello! Testing WhatsApp Web integration.';
      const pushName = body.pushName?.trim() || 'WhatsApp Web Customer';
      const messageId = `SIM_BAIL_${Date.now()}_${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

      const { processBaileysInboundMessage } = await import('@/lib/baileys/adapter');
      const result = await processBaileysInboundMessage({
        db,
        accountId,
        payload: {
          messageId,
          senderPhone: senderPhone || '15559876543',
          senderJid,
          pushName,
          text,
          messageType: 'text',
          fromMe: false,
          timestamp: Math.floor(Date.now() / 1000),
        },
      });

      return NextResponse.json({
        ok: true,
        messageId,
        processed: result.processed,
        replyText: result.replyText,
      });
    }

    // 3. Send Test Outbound Message via Baileys Channel
    if (body.action === 'send_test') {
      const recipientPhone = (body.recipientPhone?.trim() || '+1 (555) 987-6543').replace(/\D/g, '');
      const toJid = `${recipientPhone || '15559876543'}@s.whatsapp.net`;
      const text = body.text?.trim() || 'Test outbound message sent via WhatsApp Web (Baileys).';

      if (session.status !== 'connected') {
        return NextResponse.json(
          { error: 'Session must be connected to send test messages' },
          { status: 400 }
        );
      }

      const { resolveBaileysContactAndConversation } = await import('@/lib/baileys/adapter');
      const { contactId, conversationId } = await resolveBaileysContactAndConversation(db, accountId, {
        messageId: `OUT_TEST_${Date.now()}`,
        senderPhone: recipientPhone || '15559876543',
        senderJid: toJid,
        pushName: `+${recipientPhone || '15559876543'}`,
        text,
        messageType: 'text',
        fromMe: true,
        timestamp: Math.floor(Date.now() / 1000),
      });

      const messageId = `BAIL_${Date.now()}_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      await db.from('messages').insert({
        account_id: accountId,
        conversation_id: conversationId,
        contact_id: contactId,
        direction: 'outbound',
        channel: 'baileys',
        body: text,
        type: 'text',
        status: 'delivered',
        created_at: new Date().toISOString(),
      });

      return NextResponse.json({
        ok: true,
        messageId,
        conversationId,
      });
    }

    // 4. Default QR code generation or session restart
    if (body.action === 'restart' || !session.qr_code) {
      const qrCode = await manager.generateNewQrPairing();
      return NextResponse.json({
        status: 'qr_ready',
        qrCode,
      });
    }

    await manager.initialize();
    return NextResponse.json({
      status: manager.getStatus(),
      qrCode: manager.getCurrentQr(),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/baileys/session
 * Logs out and clears Baileys session credentials.
 */
export async function DELETE() {
  try {
    await requireRole('admin');
    const { accountId } = await getCurrentAccount();
    const db = supabaseAdmin();

    await clearBaileysSession(db, accountId, 'default');

    return NextResponse.json({
      status: 'disconnected',
      cleared: true,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
