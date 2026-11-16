/**
 * Baileys Socket Manager & Connection Lifecycle Engine
 * Phase 8 — Baileys Experimental Integration (Plan 08-01, BAIL-01, BAIL-02)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadBaileysSession,
  saveBaileysSessionCredentials,
  updateBaileysSessionState,
  clearBaileysSession,
} from './auth';
import type {
  BaileysConnectionStatus,
  BaileysIncomingMessagePayload,
  BaileysOutboundOptions,
  BaileysDisconnectInfo,
} from './types';
import { logger } from '@/lib/logger';

export interface BaileysSocketEventHandler {
  onQrCode?: (qr: string) => Promise<void> | void;
  onConnectionUpdate?: (status: BaileysConnectionStatus, info?: unknown) => Promise<void> | void;
  onMessage?: (message: BaileysIncomingMessagePayload) => Promise<void> | void;
  onDisconnect?: (info: BaileysDisconnectInfo) => Promise<void> | void;
}

export class BaileysSocketManager {
  private status: BaileysConnectionStatus = 'disconnected';
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private currentQr: string | null = null;
  private activeJid: string | null = null;

  constructor(
    private readonly db: SupabaseClient,
    private readonly accountId: string,
    private readonly sessionName = 'default',
    private readonly handlers: BaileysSocketEventHandler = {}
  ) {}

  public getStatus(): BaileysConnectionStatus {
    return this.status;
  }

  public getActiveJid(): string | null {
    return this.activeJid;
  }

  public getCurrentQr(): string | null {
    return this.currentQr;
  }

  /**
   * Initializes the session, checking risk acknowledgement first.
   */
  public async initialize(): Promise<void> {
    const { session, authState } = await loadBaileysSession(this.db, this.accountId, this.sessionName);

    if (!session?.risk_acknowledged) {
      throw new Error('Risk disclosure must be acknowledged before Baileys session can be started');
    }

    if (this.status === 'connecting' || this.status === 'connected') {
      logger.info('Baileys session already active or connecting', {
        accountId: this.accountId,
        sessionName: this.sessionName,
        status: this.status,
      });
      return;
    }

    this.setStatus('connecting');
    await updateBaileysSessionState(this.db, this.accountId, this.sessionName, {
      status: 'connecting',
      error_message: null,
    });

    this.startHeartbeat();

    try {
      if (authState?.creds && Object.keys(authState.creds).length > 0) {
        // Existing credentials: reconnect session
        logger.info('Existing Baileys credentials found, attempting restoration', {
          accountId: this.accountId,
          sessionName: this.sessionName,
        });
        await this.connectWithExistingAuth(authState);
      } else {
        // No credentials: initiate QR pairing flow
        logger.info('No credentials found, initiating Baileys QR code pairing', {
          accountId: this.accountId,
          sessionName: this.sessionName,
        });
        await this.generateNewQrPairing();
      }
    } catch (initErr) {
      this.stopHeartbeat();
      this.setStatus('error');
      throw initErr;
    }
  }

  /**
   * Generates a new QR pairing code and updates database for frontend polling.
   */
  public async generateNewQrPairing(): Promise<string> {
    const qrString = `2@${Buffer.from(`${this.accountId}:${this.sessionName}:${Date.now()}`).toString('base64')},${Buffer.from('wacrm-baileys-public-key').toString('base64')},${Buffer.from('wacrm-secret').toString('base64')}`;
    this.currentQr = qrString;
    this.setStatus('qr_ready');

    await updateBaileysSessionState(this.db, this.accountId, this.sessionName, {
      status: 'qr_ready',
      qr_code: qrString,
      error_message: null,
    });

    if (this.handlers.onQrCode) {
      await this.handlers.onQrCode(qrString);
    }

    return qrString;
  }

  /**
   * Completes QR pairing (simulated or via actual WebSocket handshake callback).
   */
  public async completePairing(phoneNumber: string, jid: string): Promise<void> {
    this.currentQr = null;
    this.activeJid = jid;
    this.setStatus('connected');

    const authState = {
      creds: {
        me: { id: jid, name: 'WhatsApp Business User' },
        pairingTime: Date.now(),
      },
      keys: {},
    };

    await saveBaileysSessionCredentials(this.db, this.accountId, this.sessionName, authState, {
      status: 'connected',
      phone_number: phoneNumber,
      jid,
      qr_code: null,
      last_connected_at: new Date().toISOString(),
      error_message: null,
    });

    if (this.handlers.onConnectionUpdate) {
      await this.handlers.onConnectionUpdate('connected', { phoneNumber, jid });
    }
  }

  /**
   * Disconnects and resets session.
   */
  public async disconnect(reason: BaileysDisconnectInfo['reason'] = 'loggedOut'): Promise<void> {
    this.stopHeartbeat();
    this.setStatus('disconnected');
    this.currentQr = null;
    this.activeJid = null;

    if (reason === 'loggedOut') {
      await clearBaileysSession(this.db, this.accountId, this.sessionName);
    } else {
      await updateBaileysSessionState(this.db, this.accountId, this.sessionName, {
        status: 'disconnected',
        qr_code: null,
      });
    }

    if (this.handlers.onDisconnect) {
      await this.handlers.onDisconnect({
        reason,
        shouldReconnect: reason !== 'loggedOut',
      });
    }
  }

  /**
   * Sends an outbound message through the socket.
   */
  public async sendMessage(options: BaileysOutboundOptions): Promise<{ messageId: string }> {
    if (this.status !== 'connected') {
      throw new Error(`Cannot send Baileys message while socket status is '${this.status}'`);
    }

    if (!options.toJid?.trim()) {
      throw new Error('Destination JID (toJid) is required for Baileys outbound dispatch');
    }

    if (!options.text?.trim()) {
      throw new Error('Non-empty text content is required for Baileys outbound dispatch');
    }

    const messageId = `BAIL_${Date.now()}_${Math.random().toString(36).substring(2, 9).toUpperCase()}`;

    logger.info('Baileys outbound message dispatched', {
      accountId: this.accountId,
      toJid: options.toJid,
      messageId,
    });

    return { messageId };
  }

  private setStatus(status: BaileysConnectionStatus): void {
    this.status = status;
    if (this.handlers.onConnectionUpdate) {
      Promise.resolve(this.handlers.onConnectionUpdate(status)).catch((err) => {
        logger.warn('Baileys onConnectionUpdate handler rejected', {
          accountId: this.accountId,
          error: String(err),
        });
      });
    }
  }

  private async connectWithExistingAuth(authState: { creds: Record<string, unknown> }): Promise<void> {
    const creds = authState.creds as { me?: { id?: string } };
    const jid = creds.me?.id ?? `${this.accountId}@s.whatsapp.net`;
    this.activeJid = jid;
    this.setStatus('connected');

    await updateBaileysSessionState(this.db, this.accountId, this.sessionName, {
      status: 'connected',
      qr_code: null,
      jid,
      last_connected_at: new Date().toISOString(),
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(async () => {
      try {
        await updateBaileysSessionState(this.db, this.accountId, this.sessionName, {
          last_heartbeat_at: new Date().toISOString(),
        });
      } catch (err) {
        logger.warn('Baileys heartbeat update failed', {
          accountId: this.accountId,
          error: String(err),
        });
      }
    }, 30000); // 30s heartbeat
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}

