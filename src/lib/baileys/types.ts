/**
 * Baileys WhatsApp Web Integration Types
 * Phase 8 — Baileys Experimental Integration (Plan 08-01, Plan 08-02, BAIL-01..BAIL-04)
 */

export type BaileysConnectionStatus =
  | 'disconnected'
  | 'qr_ready'
  | 'connecting'
  | 'connected'
  | 'error';

export interface BaileysSessionRecord {
  id: string;
  account_id: string;
  session_name: string;
  auth_credentials: string | null;
  qr_code: string | null;
  status: BaileysConnectionStatus;
  phone_number: string | null;
  jid: string | null;
  risk_acknowledged: boolean;
  risk_acknowledged_at: string | null;
  risk_acknowledged_by: string | null;
  last_connected_at: string | null;
  last_heartbeat_at: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface BaileysInboundLeaseResult {
  claimed: boolean;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED_RETRYABLE' | 'FAILED_FATAL';
  fencingToken: number;
  attemptCount: number;
  errorReason?: string | null;
}

export interface BaileysIncomingMessagePayload {
  messageId: string;
  senderJid: string;
  senderPhone: string;
  pushName?: string;
  messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'other';
  text?: string;
  timestamp: number;
  fromMe: boolean;
}

export interface BaileysOutboundOptions {
  toJid: string;
  text: string;
  quotedMessageId?: string;
}

export interface BaileysDisconnectInfo {
  reason:
    | 'loggedOut'
    | 'connectionClosed'
    | 'connectionLost'
    | 'restartRequired'
    | 'timedOut'
    | 'badSession'
    | 'unknown';
  statusCode?: number;
  shouldReconnect: boolean;
}

export interface BaileysWorkerConfig {
  accountId: string;
  sessionName?: string;
  heartbeatIntervalMs?: number;
}

