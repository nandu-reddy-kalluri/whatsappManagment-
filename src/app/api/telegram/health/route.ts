import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { getTelegramConfig } from '@/lib/telegram/config';
import { getMe, getWebhookInfo } from '@/lib/telegram/api';

/**
 * GET /api/telegram/health
 * Verifies live bot API connectivity and webhook delivery metrics with Telegram.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount();
    const db = supabaseAdmin();
    const config = await getTelegramConfig(db, accountId);

    if (!config || !config.botToken) {
      return NextResponse.json({
        healthy: false,
        status: 'disconnected',
        error: 'Telegram bot is not configured for this account',
      });
    }

    try {
      const [botInfo, webhookInfo] = await Promise.all([
        getMe(config.botToken),
        getWebhookInfo(config.botToken),
      ]);

      return NextResponse.json({
        healthy: true,
        status: 'connected',
        bot: {
          id: botInfo.id,
          username: botInfo.username ? `@${botInfo.username}` : undefined,
          name: botInfo.first_name,
        },
        webhook: {
          url: webhookInfo.url,
          pendingUpdateCount: webhookInfo.pending_update_count,
          lastErrorMessage: webhookInfo.last_error_message,
        },
      });
    } catch (apiErr) {
      return NextResponse.json({
        healthy: false,
        status: 'error',
        error: apiErr instanceof Error ? apiErr.message : String(apiErr),
      });
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

