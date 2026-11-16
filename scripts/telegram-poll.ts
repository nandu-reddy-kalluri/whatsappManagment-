/**
 * Local Telegram Polling Bridge for Development
 *
 * Allows receiving real-time Telegram messages on localhost:3000
 * without needing ngrok or a public tunnel.
 *
 * Polls Telegram's getUpdates API and forwards each update to
 * http://localhost:3000/api/telegram/webhook with the authentic secret token.
 */

import { createClient } from '@supabase/supabase-js';
import { decrypt } from '../src/lib/whatsapp/encryption';
import * as dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function startBridge() {
  console.log('🔄 Initializing Telegram Polling Bridge...');

  const { data: config, error: configErr } = await supabase
    .from('telegram_config')
    .select('bot_token, secret_token, bot_username')
    .eq('status', 'connected')
    .maybeSingle();

  if (configErr || !config) {
    console.error('❌ No connected Telegram bot found in telegram_config');
    process.exit(1);
  }

  const token = decrypt(config.bot_token);
  const secretToken = config.secret_token;

  console.log(`🤖 Connected to bot: ${config.bot_username || 'Telegram Bot'}`);
  console.log('📡 Listening for incoming Telegram messages on localhost:3000...');

  // Clear existing webhook so Telegram allows getUpdates
  try {
    await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`);
  } catch {}

  let offset = 0;

  while (true) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=15`
      );

      if (!res.ok) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }

      const data = (await res.json()) as {
        ok: boolean;
        result: Array<Record<string, unknown> & { update_id: number }>;
      };

      if (data.ok && Array.isArray(data.result) && data.result.length > 0) {
        for (const update of data.result) {
          offset = update.update_id + 1;

          console.log(`📨 Received update #${update.update_id} from Telegram. Forwarding to webhook...`);

          try {
            const webhookRes = await fetch('http://localhost:3000/api/telegram/webhook', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-telegram-bot-api-secret-token': secretToken,
              },
              body: JSON.stringify(update),
            });

            console.log(`✅ Webhook processed update #${update.update_id} (Status ${webhookRes.status})`);
          } catch (whErr) {
            console.error(`⚠️ Webhook forward error for update #${update.update_id}:`, whErr);
          }
        }
      }
    } catch {
      // Network hiccup — back off briefly
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

startBridge().catch(console.error);
