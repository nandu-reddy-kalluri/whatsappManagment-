/**
 * Baileys Session Auth Storage & Database Persistence
 * Phase 8 — Baileys Experimental Integration (Plan 08-01, BAIL-01, BAIL-02)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import type { BaileysSessionRecord, BaileysInboundLeaseResult } from './types';
import { logger } from '@/lib/logger';

export interface BaileysAuthState {
  creds: Record<string, unknown>;
  keys: Record<string, unknown>;
}

/**
 * Loads and decrypts Baileys session credentials from Supabase.
 */
export async function loadBaileysSession(
  db: SupabaseClient,
  accountId: string,
  sessionName = 'default'
): Promise<{ session: BaileysSessionRecord | null; authState: BaileysAuthState | null }> {
  const { data, error } = await db
    .from('baileys_sessions')
    .select('*')
    .eq('account_id', accountId)
    .eq('session_name', sessionName)
    .maybeSingle();

  if (error || !data) {
    return { session: null, authState: null };
  }

  const session = data as BaileysSessionRecord;
  if (!session.auth_credentials) {
    return { session, authState: null };
  }

  try {
    const decryptedJson = decrypt(session.auth_credentials);
    const authState = JSON.parse(decryptedJson) as BaileysAuthState;
    return { session, authState };
  } catch (decErr) {
    logger.error('Failed to decrypt Baileys session credentials', {
      accountId,
      sessionName,
      error: String(decErr),
    });
    return { session, authState: null };
  }
}

/**
 * Encrypts and saves Baileys session credentials to Supabase.
 */
export async function saveBaileysSessionCredentials(
  db: SupabaseClient,
  accountId: string,
  sessionName: string,
  authState: BaileysAuthState,
  extra?: Partial<BaileysSessionRecord>
): Promise<void> {
  const serialized = JSON.stringify(authState);
  const encrypted = encrypt(serialized);

  const { error } = await db.from('baileys_sessions').upsert(
    {
      account_id: accountId,
      session_name: sessionName,
      auth_credentials: encrypted,
      updated_at: new Date().toISOString(),
      ...extra,
    },
    { onConflict: 'account_id,session_name' }
  );

  if (error) {
    logger.error('Failed to save Baileys session credentials', {
      accountId,
      sessionName,
      error: error.message,
    });
    throw new Error(`Failed to save Baileys session credentials: ${error.message}`);
  }
}

/**
 * Updates session status, QR code, phone number, and heartbeat in database.
 */
export async function updateBaileysSessionState(
  db: SupabaseClient,
  accountId: string,
  sessionName: string,
  updates: Partial<BaileysSessionRecord>
): Promise<void> {
  const { error } = await db
    .from('baileys_sessions')
    .update({
      ...updates,
      last_heartbeat_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('account_id', accountId)
    .eq('session_name', sessionName);

  if (error) {
    logger.error('Failed to update Baileys session state', {
      accountId,
      sessionName,
      error: error.message,
    });
    throw new Error(`Failed to update Baileys session state: ${error.message}`);
  }
}

/**
 * Clears Baileys credentials and resets session to disconnected.
 */
export async function clearBaileysSession(
  db: SupabaseClient,
  accountId: string,
  sessionName = 'default'
): Promise<void> {
  const { error } = await db
    .from('baileys_sessions')
    .update({
      auth_credentials: null,
      qr_code: null,
      status: 'disconnected',
      phone_number: null,
      jid: null,
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq('account_id', accountId)
    .eq('session_name', sessionName);

  if (error) {
    logger.error('Failed to clear Baileys session', { accountId, sessionName, error: error.message });
    throw new Error(`Failed to clear Baileys session: ${error.message}`);
  }
}

/**
 * Atomic lease claims for Baileys inbound message deduplication.
 */
export async function claimBaileysInboundLease(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
  leaseHolder = 'baileys_worker',
  leaseSeconds = 60,
  conversationId?: string
): Promise<BaileysInboundLeaseResult> {
  const { data, error } = await db.rpc('claim_baileys_inbound_lease', {
    p_account_id: accountId,
    p_message_id: messageId,
    p_lease_holder: leaseHolder,
    p_lease_seconds: leaseSeconds,
    p_conversation_id: conversationId ?? null,
  });

  if (error) {
    logger.error('Failed to claim Baileys inbound idempotency lease', {
      accountId,
      messageId,
      error: error.message,
    });
    throw new Error(`Idempotency lease error: ${error.message}`);
  }

  const row = Array.isArray(data) ? data[0] : data;
  return {
    claimed: Boolean(row?.claimed),
    status: row?.status ?? 'PROCESSING',
    fencingToken: Number(row?.fencing_token ?? 1),
    attemptCount: Number(row?.attempt_count ?? 1),
    errorReason: row?.error_reason ?? null,
  };
}

export async function completeBaileysInboundLease(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
  fencingToken: number
): Promise<boolean> {
  const { data, error } = await db.rpc('complete_baileys_inbound_lease', {
    p_account_id: accountId,
    p_message_id: messageId,
    p_fencing_token: fencingToken,
  });

  if (error) {
    logger.error('Failed to complete Baileys inbound lease', { accountId, messageId, error: error.message });
    return false;
  }
  return Boolean(data);
}

export async function renewBaileysInboundLease(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
  fencingToken: number,
  leaseSeconds = 60
): Promise<boolean> {
  const { data, error } = await db.rpc('renew_baileys_inbound_lease', {
    p_account_id: accountId,
    p_message_id: messageId,
    p_fencing_token: fencingToken,
    p_lease_seconds: leaseSeconds,
  });

  if (error) {
    logger.error('Failed to renew Baileys inbound lease', { accountId, messageId, error: error.message });
    return false;
  }
  return Boolean(data);
}

export async function failBaileysInboundLease(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
  fencingToken: number,
  retryable = true,
  errorReason?: string
): Promise<boolean> {
  const { data, error } = await db.rpc('fail_baileys_inbound_lease', {
    p_account_id: accountId,
    p_message_id: messageId,
    p_fencing_token: fencingToken,
    p_retryable: retryable,
    p_error_reason: errorReason ?? null,
  });

  if (error) {
    logger.error('Failed to fail Baileys inbound lease', { accountId, messageId, error: error.message });
    return false;
  }
  return Boolean(data);
}

