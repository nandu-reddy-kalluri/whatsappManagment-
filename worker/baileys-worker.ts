/**
 * Standalone Baileys Background Worker Process
 * Phase 8 — Baileys Experimental Integration (Plan 08-01, BAIL-01, BAIL-02)
 *
 * Runs isolated from Next.js serverless route handlers to maintain persistent
 * WebSockets, handle multi-device authentication, and monitor connection lifecycles.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { BaileysSocketManager } from '../src/lib/baileys/manager';
import type { BaileysSessionRecord } from '../src/lib/baileys/types';

const POLL_INTERVAL_MS = 10000;

class BaileysWorkerService {
  private db: SupabaseClient | null = null;
  private activeManagers = new Map<string, BaileysSocketManager>();
  private pollTimer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private apiBaseUrl = '';
  private workerSecret = '';

  public async start(): Promise<void> {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    this.apiBaseUrl = process.env.API_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    this.workerSecret = process.env.INTERNAL_WORKER_SECRET || (process.env.NODE_ENV !== 'production' ? 'wacrm-baileys-worker-internal-key' : '');

    if (!supabaseUrl || !supabaseKey) {
      console.error('[BaileysWorker] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      process.exit(1);
    }

    this.db = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    this.isRunning = true;
    console.log('[BaileysWorker] Background worker started. Polling for sessions...');

    // Run first sync immediately then set interval
    await this.syncSessions();
    this.pollTimer = setInterval(() => void this.syncSessions(), POLL_INTERVAL_MS);

    this.setupSignalHandlers();
  }

  public async stop(): Promise<void> {
    this.isRunning = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    console.log('[BaileysWorker] Shutting down active sessions...');
    const disconnectPromises: Promise<void>[] = [];
    for (const [key, manager] of this.activeManagers.entries()) {
      console.log(`[BaileysWorker] Stopping session ${key}`);
      disconnectPromises.push(manager.disconnect('connectionClosed'));
    }
    await Promise.all(disconnectPromises);
    this.activeManagers.clear();
    console.log('[BaileysWorker] Graceful shutdown complete.');
  }

  private async syncSessions(): Promise<void> {
    if (!this.db || !this.isRunning) return;

    try {
      // Find sessions requiring active connection or pairing
      const { data: sessions, error } = await this.db
        .from('baileys_sessions')
        .select('*')
        .in('status', ['connecting', 'qr_ready', 'connected'])
        .eq('risk_acknowledged', true);

      if (error) {
        console.error('[BaileysWorker] Error polling baileys_sessions:', error.message);
        return;
      }

      const activeKeys = new Set<string>();

      for (const raw of sessions || []) {
        const session = raw as BaileysSessionRecord;
        const key = `${session.account_id}:${session.session_name}`;
        activeKeys.add(key);

        if (!this.activeManagers.has(key)) {
          console.log(`[BaileysWorker] Initializing manager for session: ${key}`);
          const manager = new BaileysSocketManager(
            this.db,
            session.account_id,
            session.session_name,
            {
              onQrCode: (qr) => {
                console.log(`[BaileysWorker] QR updated for ${key} (len=${qr.length})`);
              },
              onConnectionUpdate: (status) => {
                console.log(`[BaileysWorker] Status for ${key}: ${status}`);
              },
              onDisconnect: (info) => {
                console.warn(`[BaileysWorker] Session ${key} disconnected (${info.reason})`);
              },
              onMessage: async (payload) => {
                console.log(`[BaileysWorker] Inbound message ${payload.messageId} for ${key}`);
                if (!this.apiBaseUrl) return;
                try {
                  const res = await fetch(`${this.apiBaseUrl}/api/baileys/inbound`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      ...(this.workerSecret ? { 'x-baileys-worker-secret': this.workerSecret } : {}),
                    },
                    body: JSON.stringify({
                      accountId: session.account_id,
                      payload,
                    }),
                  });
                  if (!res.ok) {
                    console.error(`[BaileysWorker] Inbound forward failed: ${res.status} ${res.statusText}`);
                  }
                } catch (msgErr) {
                  console.error('[BaileysWorker] Failed to forward inbound message:', msgErr);
                }
              },
            }
          );

          this.activeManagers.set(key, manager);
          void manager.initialize().catch((initErr) => {
            console.error(`[BaileysWorker] Initialization failed for ${key}:`, initErr);
          });
        }
      }

      // Cleanup removed or disconnected sessions
      for (const [key, manager] of this.activeManagers.entries()) {
        if (!activeKeys.has(key)) {
          console.log(`[BaileysWorker] Removing inactive manager for ${key}`);
          void manager.disconnect('connectionClosed').catch((discErr) => {
            console.error(`[BaileysWorker] Error disconnecting ${key}:`, discErr);
          });
          this.activeManagers.delete(key);
        }
      }
    } catch (err) {
      console.error('[BaileysWorker] Unexpected error in syncSessions:', err);
    }
  }

  private setupSignalHandlers(): void {
    const handleShutdown = async (signal: string) => {
      console.log(`\n[BaileysWorker] Received ${signal}, initiating graceful shutdown...`);
      await this.stop();
      process.exit(0);
    };

    process.on('SIGINT', () => void handleShutdown('SIGINT'));
    process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
  }
}

// Auto-run if executed directly
if (require.main === module) {
  const worker = new BaileysWorkerService();
  void worker.start();
}

export { BaileysWorkerService };

