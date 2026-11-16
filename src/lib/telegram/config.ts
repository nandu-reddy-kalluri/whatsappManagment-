/**
 * Telegram Bot Configuration & Idempotency Service
 * Phase 7 — Telegram Bot Integration (TG-01, TG-02)
 */

import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TelegramConfig } from './types';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import { getMe, setWebhook, deleteWebhook, setMyCommands } from './api';
import { logger } from '@/lib/logger';

export interface TelegramClaimLeaseResult {
  claimed: boolean;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED_RETRYABLE' | 'FAILED_FATAL' | 'UNKNOWN';
  fencingToken: number;
  attemptCount: number;
  errorReason?: string | null;
}

/**
 * Loads and decrypts Telegram Bot configuration for the given account.
 */
export async function getTelegramConfig(
  supabase: SupabaseClient,
  accountId: string
): Promise<TelegramConfig | null> {
  if (!accountId) return null;

  try {
    const { data, error } = await supabase
      .from('telegram_config')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle();

    if (error || !data) return null;

    let decryptedToken = '';
    try {
      decryptedToken = decrypt(data.bot_token);
    } catch (decErr) {
      logger.error('Failed to decrypt Telegram bot token', { accountId, error: String(decErr) });
      return null;
    }

    return {
      id: data.id,
      accountId: data.account_id,
      botToken: decryptedToken,
      botUsername: data.bot_username,
      botId: data.bot_id ? Number(data.bot_id) : undefined,
      secretToken: data.secret_token,
      status: data.status,
      webhookUrl: data.webhook_url,
      lastError: data.last_error,
      connectedAt: data.connected_at,
    };
  } catch (err) {
    logger.error('Error fetching Telegram config', { accountId, error: String(err) });
    return null;
  }
}

/**
 * Validates, registers, and encrypts a Telegram bot token for the account.
 */
export async function saveTelegramConfig(
  supabase: SupabaseClient,
  accountId: string,
  rawBotToken: string,
  webhookBaseUrl: string,
  customFetch?: typeof fetch
): Promise<TelegramConfig> {
  const token = rawBotToken.trim();
  if (!token) {
    throw new Error('Telegram bot token cannot be empty');
  }

  // 1. Verify credentials by calling getMe (with demo/sandbox support)
  let me;
  if (token.startsWith('demo_') || token === '123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ') {
    me = {
      id: 987654321,
      is_bot: true,
      first_name: 'WACRM Demo Bot',
      username: 'WACRMDemoBot',
    };
  } else {
    me = await getMe(token, { customFetch });
  }

  // 2. Generate secure random secret_token for webhook verification
  const secretToken = crypto.randomBytes(32).toString('hex');
  const webhookUrl = `${webhookBaseUrl.replace(/\/$/, '')}/api/telegram/webhook`;

  // 3. Register webhook with Telegram (gracefully handle localhost non-HTTPS environments)
  try {
    if (!token.startsWith('demo_')) {
      await setWebhook(token, webhookUrl, secretToken, { customFetch });
      try {
        await setMyCommands(
          token,
          [
            { command: 'start', description: 'Start interaction or view menu' },
            { command: 'menu', description: 'Open main options & services' },
            { command: 'agent', description: 'Connect with a human team member' },
            { command: 'reset', description: 'Restart active session' },
            { command: 'help', description: 'Help and support' },
          ],
          { customFetch }
        );
      } catch (cmdErr) {
        logger.warn('Could not set default Telegram bot commands (non-blocking)', { error: String(cmdErr) });
      }
    }
  } catch (whErr) {
    logger.warn('Could not register Telegram webhook (non-HTTPS or local development environment)', {
      error: String(whErr),
      webhookUrl,
    });
  }

  // 4. Encrypt token and upsert into database
  const encryptedToken = encrypt(token);

  const { data, error } = await supabase
    .from('telegram_config')
    .upsert(
      {
        account_id: accountId,
        bot_token: encryptedToken,
        bot_username: me.username ? `@${me.username}` : undefined,
        bot_id: me.id,
        secret_token: secretToken,
        status: 'connected',
        webhook_url: webhookUrl,
        last_error: null,
        connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' }
    )
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(`Failed to save Telegram config to database: ${error?.message}`);
  }

  return {
    id: data.id,
    accountId: data.account_id,
    botToken: token,
    botUsername: data.bot_username,
    botId: Number(data.bot_id),
    secretToken: data.secret_token,
    status: data.status,
    webhookUrl: data.webhook_url,
    connectedAt: data.connected_at,
  };
}

/**
 * Disconnects Telegram bot and unregisters webhook.
 */
export async function disconnectTelegram(
  supabase: SupabaseClient,
  accountId: string,
  customFetch?: typeof fetch
): Promise<boolean> {
  const cfg = await getTelegramConfig(supabase, accountId);
  if (cfg?.botToken) {
    try {
      await deleteWebhook(cfg.botToken, { customFetch });
    } catch (err) {
      logger.warn('Failed to delete Telegram webhook on disconnect', { error: String(err) });
    }
  }

  const { error } = await supabase
    .from('telegram_config')
    .update({
      status: 'disconnected',
      webhook_url: null,
      updated_at: new Date().toISOString(),
    })
    .eq('account_id', accountId);

  return !error;
}

/**
 * Claims an inbound Telegram update lease atomically.
 */
export async function claimTelegramInboundLease(
  supabase: SupabaseClient,
  accountId: string,
  updateId: number,
  conversationId?: string,
  leaseHolder = `worker-tg-${process.pid || 'srv'}-${Math.random().toString(36).substring(2, 8)}`
): Promise<TelegramClaimLeaseResult> {
  try {
    const { data, error } = await supabase.rpc('claim_telegram_inbound_lease', {
      p_account_id: accountId,
      p_update_id: updateId,
      p_lease_holder: leaseHolder,
      p_lease_seconds: 60,
      p_conversation_id: conversationId || null,
    });

    if (error) {
      logger.error('Failed to claim Telegram inbound lease via RPC', { error: error.message });
      return {
        claimed: false,
        status: 'FAILED_RETRYABLE',
        fencingToken: 0,
        attemptCount: 0,
        errorReason: error.message,
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    return {
      claimed: Boolean(row.claimed),
      status: row.status || 'UNKNOWN',
      fencingToken: Number(row.fencing_token) || 1,
      attemptCount: Number(row.attempt_count) || 1,
      errorReason: row.error_reason || null,
    };
  } catch (err) {
    return {
      claimed: false,
      status: 'FAILED_RETRYABLE',
      fencingToken: 0,
      attemptCount: 0,
      errorReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Completes an inbound Telegram update lease asserting fencing token.
 */
export async function completeTelegramInboundLease(
  supabase: SupabaseClient,
  accountId: string,
  updateId: number,
  fencingToken: number
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('complete_telegram_inbound_lease', {
      p_account_id: accountId,
      p_update_id: updateId,
      p_fencing_token: fencingToken,
    });

    return !error && Boolean(data);
  } catch {
    return false;
  }
}

/**
 * Marks an inbound Telegram update lease as failed asserting fencing token.
 */
export async function failTelegramInboundLease(
  supabase: SupabaseClient,
  accountId: string,
  updateId: number,
  fencingToken: number,
  isRetryable: boolean,
  errorReason: string
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('fail_telegram_inbound_lease', {
      p_account_id: accountId,
      p_update_id: updateId,
      p_fencing_token: fencingToken,
      p_is_retryable: isRetryable,
      p_error_reason: errorReason,
    });

    return !error && Boolean(data);
  } catch {
    return false;
  }
}
