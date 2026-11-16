import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import {
  getTelegramConfig,
  saveTelegramConfig,
  disconnectTelegram,
} from '@/lib/telegram/config';
import type { TelegramInboundPayload } from '@/lib/telegram/types';

/**
 * GET /api/telegram/config
 * Reads current Telegram bot configuration state for the tenant.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount();
    const db = supabaseAdmin();
    const config = await getTelegramConfig(db, accountId);

    if (!config) {
      return NextResponse.json({
        configured: false,
        status: 'disconnected',
      });
    }

    return NextResponse.json({
      configured: true,
      status: config.status,
      botUsername: config.botUsername,
      botId: config.botId,
      webhookUrl: config.webhookUrl,
      connectedAt: config.connectedAt,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/telegram/config
 * Sets bot token, registers webhook with Telegram, and stores encrypted credentials.
 */
export async function POST(request: Request) {
  try {
    await requireRole('admin');
    const { accountId } = await getCurrentAccount();

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      botToken?: string;
      text?: string;
      senderName?: string;
      senderId?: number;
    };

    const db = supabaseAdmin();

    // 1. Inbound Simulation for Testing & Quality Verification
    if (body.action === 'simulate_inbound') {
      const config = await getTelegramConfig(db, accountId);
      if (!config || config.status !== 'connected') {
        return NextResponse.json(
          { error: 'Telegram bot must be connected before simulating messages' },
          { status: 400 }
        );
      }

      const { resolveTelegramContactAndConversation, buildTelegramRuntimeInput } = await import('@/lib/telegram/adapter');
      const { executeCentralAgentRuntime } = await import('@/lib/ai/runtime/engine');

      const simText = body.text?.trim() || 'Hello! What are your business services?';
      const simSenderName = body.senderName?.trim() || 'Telegram Customer';
      const simSenderId = body.senderId || 99887766;

      const mockNormalized: TelegramInboundPayload = {
        updateId: Math.floor(Date.now() / 1000),
        messageId: Date.now(),
        chatId: simSenderId,
        sender: {
          id: simSenderId,
          is_bot: false,
          first_name: simSenderName,
          username: 'test_telegram_user',
        },
        messageType: 'text',
        text: simText,
        timestamp: Date.now(),
      };

      const { contactId, conversationId } = await resolveTelegramContactAndConversation(
        db,
        accountId,
        mockNormalized
      );

      const runtimeInput = buildTelegramRuntimeInput(
        mockNormalized,
        accountId,
        conversationId,
        contactId
      );

      const runtimeResult = await executeCentralAgentRuntime(runtimeInput);

      return NextResponse.json({
        success: true,
        replyText: runtimeResult.replyText,
        conversationId,
      });
    }

    const botToken = body.botToken?.trim();

    if (!botToken) {
      return NextResponse.json(
        { error: 'Missing required field: botToken' },
        { status: 400 }
      );
    }

    // Determine webhook base URL from request headers or environment
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || 'localhost:3000';
    const proto = request.headers.get('x-forwarded-proto') || 'https';
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || `${proto}://${host}`;

    const config = await saveTelegramConfig(db, accountId, botToken, baseUrl);

    return NextResponse.json({
      success: true,
      data: {
        configured: true,
        status: config.status,
        botUsername: config.botUsername,
        botId: config.botId,
        webhookUrl: config.webhookUrl,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/telegram/config
 * Disconnects Telegram bot and removes webhook.
 */
export async function DELETE() {
  try {
    await requireRole('admin');
    const { accountId } = await getCurrentAccount();

    const db = supabaseAdmin();
    await disconnectTelegram(db, accountId);

    return NextResponse.json({
      success: true,
      message: 'Telegram bot disconnected and webhook removed',
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

